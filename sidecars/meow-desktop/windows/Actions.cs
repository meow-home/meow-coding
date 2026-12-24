using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Interop.UIAutomationClient;

namespace MeowDesktop
{
    /// <summary>
    /// Acts on a window without the mouse, the keyboard or the focus. What cannot be done that way is
    /// reported as `unsupported`, never attempted another way.
    /// </summary>
    static class Actions
    {
        const int ChangeWaitMs = 700;
        const int CallWaitMs = 2500;
        const int MaxReplaced = 500;
        const double NoScroll = -1;
        const int EmReplaceSel = 0xC2;
        const int EsPassword = 0x20;
        const int EsReadOnly = 0x800;

        /// <summary>Controls that act on key messages without having the focus.</summary>
        static readonly Regex ClassicControl = new Regex(
            @"^(Edit|RichEdit.*|ListBox|ComboBox|Button|SysListView32|SysTreeView32|SysTabControl32|msctls_\w+|WindowsForms10\..+)$",
            RegexOptions.IgnoreCase);

        static readonly Regex ClassicEdit = new Regex(@"^(Edit|RichEdit.*|WindowsForms10\.(EDIT|RichEdit).*)$", RegexOptions.IgnoreCase);

        static readonly Regex ClassicButton = new Regex(@"^(Button|WindowsForms10\.BUTTON.*)$", RegexOptions.IgnoreCase);

        static readonly Dictionary<string, int> Keys = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
        {
            { "backspace", 0x08 }, { "tab", 0x09 }, { "enter", 0x0D }, { "escape", 0x1B }, { "space", 0x20 },
            { "pageup", 0x21 }, { "pagedown", 0x22 }, { "end", 0x23 }, { "home", 0x24 },
            { "left", 0x25 }, { "up", 0x26 }, { "right", 0x27 }, { "down", 0x28 }, { "delete", 0x2E },
            { "f1", 0x70 }, { "f2", 0x71 }, { "f3", 0x72 }, { "f4", 0x73 }, { "f5", 0x74 }, { "f6", 0x75 },
            { "f7", 0x76 }, { "f8", 0x77 }, { "f9", 0x78 }, { "f10", 0x79 }, { "f11", 0x7A }, { "f12", 0x7B }
        };

        class Outcome
        {
            public string Result = "done";
            public string Detail;
            public readonly Dictionary<string, object> Extra = new Dictionary<string, object>();

            public static Outcome Unsupported(string detail)
            {
                return new Outcome { Result = "unsupported", Detail = detail };
            }
        }

        public static Failure Elevated()
        {
            return new Failure("elevated", "the app runs as administrator, so Windows does not let Meow control it");
        }

        public static object Invoke(Params p)
        {
            return Run(p, window =>
            {
                var element = Climb(Elements.Find(window, p), e => Elements.IsInteractive(e.CurrentControlType) && e.CurrentControlType != Uia.Document);
                if (element == null) return Outcome.Unsupported("nothing at this place can be clicked in the background");
                if (element.CurrentIsEnabled == 0) return Outcome.Unsupported("the control is disabled");
                var press = Press(element);
                if (press == null)
                {
                    var type = element.CurrentControlType;
                    return Outcome.Unsupported(type == Uia.Edit
                        ? "a text field needs no click; type into it directly"
                        : "this control does not accept a background click");
                }
                // Asked before the press, which may close the window.
                var opens = OpensOnInvoke(element);
                var outcome = Watch(window, press);
                if (opens && outcome.Detail == null)
                {
                    outcome.Detail = "selected; opening it takes a double click, which does not work in the background";
                }
                return outcome;
            });
        }

        public static object SetText(Params p)
        {
            return Run(p, window =>
            {
                var text = p.Text("text");
                var element = Climb(Elements.Find(window, p), e => e.CurrentIsPassword != 0 || TakesText(e));
                if (element == null) return Outcome.Unsupported("this control does not accept text in the background");
                var handle = element.CurrentNativeWindowHandle;
                var classic = handle != IntPtr.Zero && ClassicEdit.IsMatch(Native.ClassName(handle));
                var style = classic ? Native.Style(handle) : 0;
                if (element.CurrentIsPassword != 0 || (style & EsPassword) != 0)
                {
                    throw new Failure("password", "this is a password field; the user has to fill it in");
                }
                if (element.CurrentIsEnabled == 0) return Outcome.Unsupported("the control is disabled");

                var value = Uia.Pattern<IUIAutomationValuePattern>(element, Uia.ValuePattern);
                if ((value != null && value.CurrentIsReadOnly != 0) || (style & EsReadOnly) != 0)
                {
                    throw new Failure("read-only", "this field is read-only");
                }
                var before = value != null ? value.CurrentValue ?? "" : ClassicText(handle);
                if (before != "" && !p.Flag("overwrite"))
                {
                    if (!classic) throw new Failure("not-empty", "the field is not empty and text cannot be inserted; set overwrite to replace its content");
                    Native.Send(handle, EmReplaceSel, 1, text);
                    var inserted = value != null ? value.CurrentValue ?? "" : ClassicText(handle);
                    return inserted != before || text == ""
                        ? new Outcome { Detail = "inserted at the cursor of the field" }
                        : new Outcome { Result = "ineffective", Detail = "the field did not change" };
                }

                if (value != null) value.SetValue(text);
                else Native.Send(handle, 0x0C, 0, text); // WM_SETTEXT
                var after = "";
                var timer = Stopwatch.StartNew();
                do
                {
                    Thread.Sleep(50);
                    after = value != null ? value.CurrentValue ?? "" : ClassicText(handle);
                }
                while (!SameText(after, text) && timer.ElapsedMilliseconds < ChangeWaitMs);
                var outcome = SameText(after, text)
                    ? new Outcome()
                    : Unseen(window) ?? new Outcome { Result = "ineffective", Detail = "the field shows something else than the text that was typed" };
                if (before != "") outcome.Extra["replaced"] = before.Length > MaxReplaced ? before.Substring(0, MaxReplaced) : before;
                return outcome;
            });
        }

        public static object Key(Params p)
        {
            return Run(p, window =>
            {
                int key;
                if (!Keys.TryGetValue(p.Text("key"), out key))
                {
                    return Outcome.Unsupported("only single keys without Ctrl, Alt or Shift work in the background: " + string.Join(", ", Keys.Keys));
                }
                var element = Climb(Elements.Find(window, p), e => e.CurrentNativeWindowHandle != IntPtr.Zero);
                var handle = element == null ? IntPtr.Zero : element.CurrentNativeWindowHandle;
                if (handle == IntPtr.Zero || !ClassicControl.IsMatch(Native.ClassName(handle)))
                {
                    return Outcome.Unsupported("this control does not accept keys in the background");
                }
                return Watch(window, () =>
                {
                    var scan = Native.ScanCode(key);
                    var extended = key >= 0x21 && key <= 0x2E ? 1L << 24 : 0L;
                    Native.Post(handle, 0x100, key, 1L | (long)scan << 16 | extended);
                    Native.Post(handle, 0x101, key, 1L | (long)scan << 16 | extended | 3L << 30);
                });
            });
        }

        public static object Scroll(Params p)
        {
            return Run(p, window =>
            {
                var direction = p.Text("direction");
                var amount = Math.Max(1, Math.Min(50, p.Int("amount")));
                var vertical = direction == "up" || direction == "down";
                var forward = direction == "down" || direction == "right";
                var target = Elements.Find(window, p);
                var element = Climb(target, e => CanScroll(e, vertical));
                if (element != null)
                {
                    var scroll = Uia.Pattern<IUIAutomationScrollPattern>(element, Uia.ScrollPattern);
                    var start = Position(scroll, vertical);
                    if (start == (forward ? 100 : 0)) return new Outcome { Result = "ineffective", Detail = "already at the end" };
                    var step = forward ? ScrollAmount.ScrollAmount_SmallIncrement : ScrollAmount.ScrollAmount_SmallDecrement;
                    try
                    {
                        for (var i = 0; i < amount * 3; i++)
                        {
                            scroll.Scroll(vertical ? ScrollAmount.ScrollAmount_NoAmount : step, vertical ? step : ScrollAmount.ScrollAmount_NoAmount);
                        }
                    }
                    catch (COMException error)
                    {
                        if (Uia.IsGone(error)) throw;
                    }
                    catch (InvalidOperationException) { }
                    if (Moved(scroll, vertical, start)) return new Outcome();

                    // Some apps offer only an absolute position.
                    var view = vertical ? scroll.CurrentVerticalViewSize : scroll.CurrentHorizontalViewSize;
                    var to = Math.Max(0, Math.Min(100, start + (forward ? 1 : -1) * Math.Max(1, view * amount * 0.1)));
                    scroll.SetScrollPercent(vertical ? NoScroll : to, vertical ? to : NoScroll);
                    if (Moved(scroll, vertical, start)) return new Outcome();
                }

                var owner = Climb(target, e => e.CurrentNativeWindowHandle != IntPtr.Zero);
                if (owner == null) return Outcome.Unsupported("this place does not scroll in the background");
                var rect = Uia.Rect(target.CurrentBoundingRectangle);
                var at = ((long)(rect.Y + rect.Height / 2) & 0xFFFF) << 16 | ((long)(rect.X + rect.Width / 2) & 0xFFFF);
                var wheel = 120 * (vertical ? (forward ? -1 : 1) : (forward ? 1 : -1));
                return Watch(window, () =>
                {
                    for (var i = 0; i < amount; i++)
                    {
                        Native.Post(owner.CurrentNativeWindowHandle, vertical ? 0x20A : 0x20E, (long)wheel << 16, at);
                    }
                });
            });
        }

        public static object Menu(Params p)
        {
            return Run(p, window =>
            {
                var path = p.Has("path") ? p.Texts("path") : new string[0];
                var bar = Native.GetMenu(window);
                return bar != IntPtr.Zero ? ClassicMenu(window, bar, path) : ControlMenu(window, path);
            });
        }

        static object Run(Params p, Func<IntPtr, Outcome> act)
        {
            var window = p.Window();
            if (Native.IsElevated(Native.ProcessId(window))) throw Elevated();
            if (Native.IsIconic(window)) throw new Failure("minimized", "the window is minimized");
            var foreground = Native.GetForegroundWindow();
            Outcome outcome;
            Native.HoldForeground(true);
            try
            {
                outcome = act(window);
            }
            catch (COMException error)
            {
                if (Uia.IsGone(error)) throw new Failure("stale", "the control no longer exists");
                if (!Uia.IsDisabled(error)) throw;
                outcome = Outcome.Unsupported("the control is disabled");
            }
            finally
            {
                Native.HoldForeground(false);
            }
            var result = new Dictionary<string, object>(outcome.Extra)
            {
                { "outcome", outcome.Result },
                { "foregroundChanged", Native.GetForegroundWindow() != foreground }
            };
            if (outcome.Detail != null) result["detail"] = outcome.Detail;
            return result;
        }

        /// <summary>The element itself or its closest parent that fits.</summary>
        static IUIAutomationElement Climb(IUIAutomationElement element, Func<IUIAutomationElement, bool> fits)
        {
            for (var e = element; e != null; e = Uia.Client.ControlViewWalker.GetParentElement(e))
            {
                if (fits(e)) return e;
            }
            return null;
        }

        /// <summary>For an item that can be selected, "invoke" is what a double click does.</summary>
        static bool OpensOnInvoke(IUIAutomationElement element)
        {
            return element.CurrentControlType == Uia.ListItem
                && Uia.Pattern<IUIAutomationInvokePattern>(element, Uia.InvokePattern) != null
                && Uia.Pattern<IUIAutomationSelectionItemPattern>(element, Uia.SelectionItemPattern) != null;
        }

        static Action Press(IUIAutomationElement element)
        {
            var handle = element.CurrentNativeWindowHandle;
            if (handle != IntPtr.Zero && ClassicButton.IsMatch(Native.ClassName(handle))) return () => PressClassic(handle);
            // A click selects. Invoking a file in a list would open it, and a program would start without approval.
            if (OpensOnInvoke(element)) return Uia.Pattern<IUIAutomationSelectionItemPattern>(element, Uia.SelectionItemPattern).Select;
            var invoke = Uia.Pattern<IUIAutomationInvokePattern>(element, Uia.InvokePattern);
            if (invoke != null) return invoke.Invoke;
            var toggle = Uia.Pattern<IUIAutomationTogglePattern>(element, Uia.TogglePattern);
            if (toggle != null) return toggle.Toggle;
            var select = Uia.Pattern<IUIAutomationSelectionItemPattern>(element, Uia.SelectionItemPattern);
            if (select != null) return select.Select;
            var expand = Uia.Pattern<IUIAutomationExpandCollapsePattern>(element, Uia.ExpandCollapsePattern);
            if (expand == null || expand.CurrentExpandCollapseState == ExpandCollapseState.ExpandCollapseState_LeafNode) return null;
            if (expand.CurrentExpandCollapseState == ExpandCollapseState.ExpandCollapseState_Collapsed) return expand.Expand;
            return expand.Collapse;
        }

        /// <summary>
        /// Tells the owner of a button that it was clicked. UI Automation simulates the click instead, which gives
        /// the button the focus and brings its window to the front.
        /// </summary>
        static void PressClassic(IntPtr button)
        {
            const int GetCheck = 0xF0, SetCheck = 0xF1, Click = 0xF5;
            if (Native.ClassName(button).StartsWith("WindowsForms", StringComparison.OrdinalIgnoreCase))
            {
                // WinForms answers this message with the Click event alone, without the focus.
                Native.Post(button, Click, 0, 0);
                return;
            }
            var kind = Native.Style(button) & 0xF;
            // Only the "auto" kinds change their own mark; the app does it for the others.
            if (kind == 3) Native.Send(button, SetCheck, Native.Ask(button, GetCheck) == 0 ? 1 : 0, 0L);
            if (kind == 6) Native.Send(button, SetCheck, (Native.Ask(button, GetCheck) + 1) % 3, 0L);
            if (kind == 9)
            {
                foreach (var other in Native.ButtonGroup(button)) Native.Send(other, SetCheck, other == button ? 1 : 0, 0L);
            }
            Native.Post(Native.GetParent(button), 0x111, Native.GetDlgCtrlID(button) & 0xFFFF, button.ToInt64());
        }

        /// <summary>Runs an action and reports whether anything visible came of it.</summary>
        static Outcome Watch(IntPtr window, Action act)
        {
            var before = Look(window);
            Exception error = null;
            // A button that opens a modal dialog keeps its call waiting until the dialog is closed.
            var thread = new Thread(() =>
            {
                try
                {
                    act();
                }
                catch (Exception e)
                {
                    error = e;
                }
            });
            thread.IsBackground = true;
            thread.Start();
            var finished = thread.Join(CallWaitMs);
            if (finished && error != null)
            {
                var known = error as COMException;
                if (known != null && (Uia.IsGone(known) || Uia.IsDisabled(known))) throw known;
                return Outcome.Unsupported("the control refused the action");
            }
            var timer = Stopwatch.StartNew();
            do
            {
                if (Look(window) != before) return new Outcome();
                Thread.Sleep(PauseMs);
            }
            while (timer.ElapsedMilliseconds < ChangeWaitMs);
            if (!finished) return new Outcome { Result = "ineffective", Detail = "the app is still busy with it" };
            return Unseen(window) ?? new Outcome { Result = "ineffective", Detail = "nothing visible changed" };
        }

        const int PauseMs = 80;

        /// <summary>For an action that was accepted by a window that does not show its effects.</summary>
        static Outcome Unseen(IntPtr window)
        {
            return Elements.IsFrozen(window)
                ? new Outcome { Detail = "sent, but not verified: the window is completely covered and does not update until a part of it can be seen" }
                : null;
        }

        /// <summary>A covered Chromium window may not repaint, so its controls are compared as well as its picture.</summary>
        static string Look(IntPtr window)
        {
            var text = new StringBuilder();
            foreach (var other in Windows.TopLevel().Where(w => Native.ProcessId(w) == Native.ProcessId(window)))
            {
                text.Append(Windows.Id(other)).Append(Native.Title(other)).Append(Native.IsIconic(other)).Append('\n');
            }
            try
            {
                using (var picture = Capture.Shoot(window))
                {
                    var hash = 17;
                    foreach (var pixel in Capture.Pixels(picture, new Rectangle(Point.Empty, picture.Size))) hash = unchecked(hash * 31 + pixel);
                    text.Append(hash).Append('\n');
                }
                text.Append(Elements.Signature(window));
            }
            catch (Failure) { }
            catch (COMException) { }
            return text.ToString();
        }

        static bool TakesText(IUIAutomationElement element)
        {
            var type = element.CurrentControlType;
            // Not DataItem: a cell of Excel accepts the text and returns it, but the sheet does not change.
            if (type != Uia.Edit && type != Uia.Document && type != Uia.ComboBox && type != Uia.Spinner) return false;
            if (element.GetCurrentPattern(Uia.ValuePattern) != null) return true;
            var handle = element.CurrentNativeWindowHandle;
            return handle != IntPtr.Zero && ClassicEdit.IsMatch(Native.ClassName(handle));
        }

        static string ClassicText(IntPtr handle)
        {
            return Native.ControlText(handle);
        }

        static bool SameText(string a, string b)
        {
            return a.Replace("\r\n", "\n").Replace('\r', '\n').TrimEnd('\n') == b.Replace("\r\n", "\n").Replace('\r', '\n').TrimEnd('\n');
        }

        static bool CanScroll(IUIAutomationElement element, bool vertical)
        {
            var scroll = Uia.Pattern<IUIAutomationScrollPattern>(element, Uia.ScrollPattern);
            return scroll != null && (vertical ? scroll.CurrentVerticallyScrollable : scroll.CurrentHorizontallyScrollable) != 0;
        }

        static double Position(IUIAutomationScrollPattern scroll, bool vertical)
        {
            return vertical ? scroll.CurrentVerticalScrollPercent : scroll.CurrentHorizontalScrollPercent;
        }

        static bool Moved(IUIAutomationScrollPattern scroll, bool vertical, double start)
        {
            var timer = Stopwatch.StartNew();
            do
            {
                if (Position(scroll, vertical) != start) return true;
                Thread.Sleep(50);
            }
            while (timer.ElapsedMilliseconds < 300);
            return false;
        }

        static Outcome ClassicMenu(IntPtr window, IntPtr bar, string[] path)
        {
            if (path.Length == 0) return Items(Native.MenuItems(bar).Select(item => item.Text));
            var menu = bar;
            for (var depth = 0; depth < path.Length; depth++)
            {
                // The app fills in and enables the items when a menu is about to open.
                if (depth > 0) Native.Send(window, 0x117, menu.ToInt64(), 0L);
                var items = Native.MenuItems(menu);
                var item = items.FirstOrDefault(i => SameLabel(i.Text, path[depth]));
                if (item == null) return NoItem(path[depth], items.Select(i => i.Text));
                if (!item.Enabled) return Outcome.Unsupported("the menu item \"" + path[depth] + "\" is disabled");
                if (depth == path.Length - 1)
                {
                    if (item.Submenu != IntPtr.Zero) return Items(Native.MenuItems(item.Submenu).Select(i => i.Text));
                    return Watch(window, () => Native.Post(window, 0x111, item.Id, 0));
                }
                if (item.Submenu == IntPtr.Zero) return NoItem(path[depth + 1], new string[0]);
                menu = item.Submenu;
            }
            return NoItem(path[0], new string[0]);
        }

        static Outcome ControlMenu(IntPtr window, string[] path)
        {
            var bar = Uia.FindAll(Uia.Client.ElementFromHandle(window), TreeScope.TreeScope_Descendants, Uia.MenuBar)
                // The menu of the window icon (Restore, Move, Close).
                .FirstOrDefault(e => e.CurrentAutomationId != "SystemMenuBar" && e.CurrentAutomationId != "SystemMenuStrip");
            if (bar == null) return Outcome.Unsupported("the window has no menu bar; click the button that opens the menu");
            // Chromium draws its menu bar with buttons.
            var items = Uia.Each(bar.FindAll(TreeScope.TreeScope_Children, Uia.Client.ControlViewCondition)).ToList();
            if (path.Length == 0) return Items(items.Select(i => i.CurrentName));

            var opened = new Stack<IUIAutomationExpandCollapsePattern>();
            try
            {
                for (var depth = 0; ; depth++)
                {
                    var item = items.FirstOrDefault(i => SameLabel(i.CurrentName, path[depth]));
                    if (item == null) return NoItem(path[depth], items.Select(i => i.CurrentName));
                    if (item.CurrentIsEnabled == 0) return Outcome.Unsupported("the menu item \"" + path[depth] + "\" is disabled");
                    var last = depth == path.Length - 1;
                    var expand = Uia.Pattern<IUIAutomationExpandCollapsePattern>(item, Uia.ExpandCollapsePattern);
                    if (expand == null || expand.CurrentExpandCollapseState == ExpandCollapseState.ExpandCollapseState_LeafNode)
                    {
                        if (!last) return NoItem(path[depth + 1], new string[0]);
                        var invoke = Uia.Pattern<IUIAutomationInvokePattern>(item, Uia.InvokePattern);
                        if (invoke == null) return Outcome.Unsupported("the menu item cannot be chosen in the background");
                        opened.Clear();
                        return Watch(window, invoke.Invoke);
                    }
                    expand.Expand();
                    opened.Push(expand);
                    items = Opened(window, item);
                    if (last) return Items(items.Select(i => i.CurrentName));
                }
            }
            finally
            {
                foreach (var menu in opened)
                {
                    try
                    {
                        menu.Collapse();
                    }
                    catch (Exception) { }
                }
            }
        }

        /// <summary>Items of a menu that was just opened: inside its item, or in a window of its own.</summary>
        static List<IUIAutomationElement> Opened(IntPtr window, IUIAutomationElement parent)
        {
            var timer = Stopwatch.StartNew();
            while (timer.ElapsedMilliseconds < ChangeWaitMs)
            {
                var items = Uia.FindAll(parent, TreeScope.TreeScope_Descendants, Uia.MenuItem);
                if (items.Count > 0) return items;
                foreach (var popup in Windows.TopLevel().Where(w => w != window && Native.ProcessId(w) == Native.ProcessId(window)))
                {
                    items = Uia.FindAll(Uia.Client.ElementFromHandle(popup), TreeScope.TreeScope_Descendants, Uia.MenuItem);
                    if (items.Count > 0) return items;
                }
                Thread.Sleep(50);
            }
            return new List<IUIAutomationElement>();
        }

        static Outcome Items(IEnumerable<string> names)
        {
            var outcome = new Outcome();
            outcome.Extra["items"] = names.Select(Label).Where(name => name != "").ToArray();
            return outcome;
        }

        static Outcome NoItem(string name, IEnumerable<string> available)
        {
            var outcome = Outcome.Unsupported("there is no menu item \"" + name + "\"");
            outcome.Extra["items"] = available.Select(Label).Where(label => label != "").ToArray();
            return outcome;
        }

        /// <summary>Without the shortcut and the mark of the access key.</summary>
        static string Label(string text)
        {
            return (text ?? "").Split('\t')[0].Replace("&", "").Trim();
        }

        static bool SameLabel(string a, string b)
        {
            var dots = new[] { '.', '…', ' ' };
            return string.Equals(Label(a).TrimEnd(dots), Label(b).TrimEnd(dots), StringComparison.CurrentCultureIgnoreCase);
        }
    }
}
