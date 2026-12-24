using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.Text;
using System.Threading;
using Interop.UIAutomationClient;

namespace MeowDesktop
{
    /// <summary>Controls of a window, read through UI Automation.</summary>
    static class Elements
    {
        const int SettleMs = 1500;
        const int PauseMs = 100;
        const int MaxElements = 1000;
        const int MaxName = 200;
        const int MovedPx = 2;

        class Known
        {
            public IUIAutomationElement Element;
            public Rectangle Rect;
        }

        /// <summary>What a pass over the tree found; `Rect` is on the screen.</summary>
        class Seen
        {
            public IUIAutomationElement Element;
            public Rectangle Rect;
            public bool IsPage;
            public bool InPage;
        }

        class Reading
        {
            public List<Seen> Items;
            /// <summary>The window is one of Chromium and has not delivered its page yet.</summary>
            public bool Waiting;
            /// <summary>
            /// Nothing of the window can be seen, and Chromium stops drawing then: actions still work, but neither the
            /// picture nor the elements change until a part of the window shows again.
            /// </summary>
            public bool Covered;
        }

        static readonly HashSet<int> Interactive = new HashSet<int>
        {
            Uia.Button, Uia.CheckBox, Uia.ComboBox, Uia.DataItem, Uia.Document, Uia.Edit, Uia.HeaderItem, Uia.Hyperlink,
            Uia.ListItem, Uia.MenuItem, Uia.RadioButton, Uia.Slider, Uia.Spinner, Uia.SplitButton, Uia.TabItem, Uia.TreeItem
        };

        static readonly Dictionary<IntPtr, List<Known>> Listed = new Dictionary<IntPtr, List<Known>>();

        public static object List(Params p)
        {
            var window = p.Window();
            if (Native.IsIconic(window)) throw new Failure("minimized", "the window is minimized");
            if (Native.IsElevated(Native.ProcessId(window))) throw Actions.Elevated();

            // Chromium builds its tree on the first request, so the first pass misses elements.
            var timer = Stopwatch.StartNew();
            var found = Read(window);
            var complete = false;
            while (!complete && timer.ElapsedMilliseconds < SettleMs)
            {
                Thread.Sleep(PauseMs);
                var again = Read(window);
                complete = !again.Waiting && Signature(found) == Signature(again);
                found = again;
            }

            var bounds = Native.WindowRect(window);
            var known = new List<Known>();
            var elements = new List<object>();
            foreach (var item in found.Items.Take(MaxElements))
            {
                var rect = Relative(item.Rect, bounds);
                known.Add(new Known { Element = item.Element, Rect = rect });
                elements.Add(Describe(item.Element, known.Count, rect));
            }
            foreach (var closed in Listed.Keys.Where(w => !Native.IsWindow(w)).ToList()) Listed.Remove(closed);
            Listed[window] = known;
            return new Dictionary<string, object>
            {
                { "window", Protocol.Size(bounds.Size) },
                { "elements", elements },
                { "complete", complete && found.Items.Count <= MaxElements },
                { "covered", found.Covered }
            };
        }

        /// <summary>The element that a number or a point of a request means.</summary>
        public static IUIAutomationElement Find(IntPtr window, Params p)
        {
            return p.Has("element") ? ByNumber(window, p.Int("element")) : ByPoint(window, p);
        }

        public static bool IsInteractive(int controlType)
        {
            return Interactive.Contains(controlType);
        }

        /// <summary>Changes when a control appears, moves, or changes its name or state.</summary>
        public static string Signature(IntPtr window)
        {
            return Signature(Read(window));
        }

        /// <summary>Whether the window does not show the effects of an action, see <see cref="Reading.Covered"/>.</summary>
        public static bool IsFrozen(IntPtr window)
        {
            return IsChromium(window) && Windows.IsCovered(window);
        }

        static bool IsChromium(IntPtr window)
        {
            return Native.ClassName(window).StartsWith("Chrome_WidgetWin");
        }

        static IUIAutomationElement ByNumber(IntPtr window, int number)
        {
            List<Known> known;
            if (!Listed.TryGetValue(window, out known)) throw Stale("there is no element list for this window");
            if (number < 1 || number > known.Count) throw new Failure("not-found", "there is no element " + number);
            var entry = known[number - 1];
            var now = Relative(Uia.Rect(entry.Element.CurrentBoundingRectangle), Native.WindowRect(window));
            var moved = Math.Abs(now.X - entry.Rect.X) > MovedPx || Math.Abs(now.Y - entry.Rect.Y) > MovedPx
                || Math.Abs(now.Width - entry.Rect.Width) > MovedPx || Math.Abs(now.Height - entry.Rect.Height) > MovedPx;
            if (moved) throw Stale("element " + number + " has moved");
            return entry.Element;
        }

        /// <summary>
        /// The smallest element around the point. Asking UI Automation for the element at a point would return
        /// whatever covers the window.
        /// </summary>
        static IUIAutomationElement ByPoint(IntPtr window, Params p)
        {
            var bounds = Native.WindowRect(window);
            var size = p.Child("size");
            if (size.Int("width") != bounds.Width || size.Int("height") != bounds.Height) throw Stale("the window has a new size");
            var at = p.Child("point");
            var point = new Point(at.Int("x") + bounds.X, at.Int("y") + bounds.Y);
            var hit = Read(window).Items
                .Where(item => item.Rect.Contains(point))
                .OrderBy(item => (long)item.Rect.Width * item.Rect.Height)
                .FirstOrDefault();
            if (hit == null) throw new Failure("not-found", "there is no control at this point");
            return hit.Element;
        }

        static Failure Stale(string what)
        {
            return new Failure("stale", what);
        }

        static Reading Read(IntPtr window)
        {
            // One request for everything: a call per property is about 30 times slower.
            var cache = Uia.Client.CreateCacheRequest();
            foreach (var property in new[]
            {
                Uia.ControlType, Uia.Name, Uia.ClassName, Uia.FrameworkId, Uia.BoundingRectangle, Uia.IsEnabled, Uia.IsOffscreen,
                Uia.IsPassword, Uia.IsScrollPatternAvailable, Uia.IsSelected, Uia.ToggleState
            }) cache.AddProperty(property);
            cache.TreeFilter = Uia.Client.ControlViewCondition;
            cache.TreeScope = TreeScope.TreeScope_Subtree;
            var root = Uia.Client.ElementFromHandleBuildCache(window, cache);

            var seen = new List<Seen>();
            Walk(root, Native.WindowRect(window), false, seen);
            // Chromium calls a whole page off-screen while its window is covered. Its elements then
            // have to be judged by where they are.
            var pages = seen.Where(item => item.IsPage).ToList();
            var offscreen = pages.Count > 0 && pages.All(item => item.Element.CachedIsOffscreen != 0);
            return new Reading
            {
                Items = seen
                    .Where(item => IsUseful(item.Element) && (item.Element.CachedIsOffscreen == 0 || (offscreen && item.InPage)))
                    .ToList(),
                Waiting = pages.Count == 0 && IsChromium(window),
                Covered = IsFrozen(window)
            };
        }

        /// <summary>Collects what lies in `view`, the part of the window its scrolling parents leave visible.</summary>
        static void Walk(IUIAutomationElement parent, Rectangle view, bool inPage, List<Seen> seen)
        {
            foreach (var element in Uia.Each(parent.GetCachedChildren()))
            {
                var rect = Uia.Rect(element.CachedBoundingRectangle);
                var isPage = !inPage && element.CachedControlType == Uia.Document
                    && element.CachedFrameworkId == "Chrome" && string.IsNullOrEmpty(element.CachedClassName);
                if (isPage && element.GetCachedChildren() == null) continue;
                var visible = Rectangle.Intersect(rect, view);
                if (visible.Width > 0 && visible.Height > 0)
                {
                    seen.Add(new Seen { Element = element, Rect = rect, IsPage = isPage, InPage = inPage || isPage });
                }
                var scrolls = true.Equals(element.GetCachedPropertyValue(Uia.IsScrollPatternAvailable));
                Walk(element, scrolls && !rect.IsEmpty ? visible : view, inPage || isPage, seen);
            }
        }

        static bool IsUseful(IUIAutomationElement element)
        {
            return Interactive.Contains(element.CachedControlType) || !string.IsNullOrWhiteSpace(element.CachedName);
        }

        static object Describe(IUIAutomationElement element, int number, Rectangle rect)
        {
            var type = element.CachedControlType;
            var result = new Dictionary<string, object>
            {
                { "n", number },
                { "role", Uia.Role(type) },
                { "name", Clean(element.CachedName) },
                { "rect", Protocol.Rect(rect) },
                { "interactive", Interactive.Contains(type) },
                { "enabled", element.CachedIsEnabled != 0 }
            };
            var isChecked = Checked(element);
            if (isChecked != null) result["checked"] = isChecked;
            if (element.CachedIsPassword != 0) result["password"] = true;
            return result;
        }

        static object Checked(IUIAutomationElement element)
        {
            var toggle = element.GetCachedPropertyValueEx(Uia.ToggleState, 1);
            if (toggle is int) return (int)toggle == 1;
            var type = element.CachedControlType;
            if (type != Uia.RadioButton && type != Uia.TabItem && type != Uia.ListItem) return null;
            var selected = element.GetCachedPropertyValueEx(Uia.IsSelected, 1);
            // Most rows of a list are not selected; saying so for each is noise.
            return selected is bool && ((bool)selected || type == Uia.RadioButton) ? selected : null;
        }

        static string Clean(string name)
        {
            var text = string.Join(" ", (name ?? "").Split((char[])null, StringSplitOptions.RemoveEmptyEntries));
            return text.Length > MaxName ? text.Substring(0, MaxName) + "…" : text;
        }

        static string Signature(Reading reading)
        {
            var text = new StringBuilder();
            foreach (var item in reading.Items)
            {
                text.Append(item.Element.CachedControlType).Append('|').Append(item.Element.CachedName).Append('|').Append(item.Rect)
                    .Append('|').Append(item.Element.CachedIsEnabled).Append('|').Append(Checked(item.Element)).Append('\n');
            }
            return text.ToString();
        }

        static Rectangle Relative(Rectangle rect, Rectangle window)
        {
            rect.Offset(-window.X, -window.Y);
            return rect;
        }
    }
}
