using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

namespace MeowDesktop
{
    /// <summary>The whole screen, for full control.</summary>
    static class Screen
    {
        const int FocusWaitMs = 500, SettlePauseMs = 60, FrontWaitMs = 600, OpenWaitMs = 1000;
        const int Attempts = 3;

        static readonly string WindowsDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);

        static readonly HashSet<string> TaskbarClasses = new HashSet<string>
        {
            "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "TaskListThumbnailWnd", "XamlExplorerHostIslandWindow"
        };

        /// <summary>
        /// Everything on the screen that takes clicks, topmost first, also windows that `windows.list` leaves out.
        /// </summary>
        public static object State(Params p)
        {
            if (p.Has("settleMs")) Settle(Native.Desktop(), p.Int("settleMs"));
            if (p.Flag("focus")) WaitForFront();
            var windows = Visible().Select(window =>
            {
                var result = Windows.Describe(window);
                var shell = ShellPart(window);
                if (shell != null) result["shell"] = shell;
                return (object)result;
            }).ToList();
            var state = new Dictionary<string, object>
            {
                { "windows", windows },
                { "foreground", Windows.Id(Native.GetForegroundWindow()) },
                { "displays", Native.Displays().Select(display => new Dictionary<string, object>
                    {
                        { "id", display.Id }, { "bounds", Protocol.Rect(display.Bounds) }, { "primary", display.Primary }
                    }).ToList()
                }
            };
            if (p.Has("points"))
            {
                state["at"] = p.Texts("points").Select(text =>
                {
                    var parts = text.Split(',');
                    return Windows.Id(Native.RootAt(new Point(int.Parse(parts[0]), int.Parse(parts[1]))));
                }).ToList();
            }
            if (p.Flag("focus")) state["password"] = PasswordHasFocus();
            return state;
        }

        /// <summary>
        /// A picture of a part of the screen. Every window that is not in `allow` is painted over before the picture
        /// is written, wherever a part of it can be seen. `changed`: there is a window that is not in `known`.
        /// </summary>
        public static object Capture(Params p)
        {
            var r = p.Child("region");
            var area = new Rectangle(r.Int("x"), r.Int("y"), r.Int("width"), r.Int("height"));
            area.Intersect(Native.Desktop());
            if (area.Width <= 0 || area.Height <= 0) throw new Failure("invalid", "the region is outside the screen");
            var allowed = new HashSet<string>(p.Texts("allow"));
            var known = new HashSet<string>(p.Texts("known"));
            var hidden = new List<Rectangle>();
            Bitmap picture = null;
            try
            {
                for (var attempt = 0; attempt < Attempts; attempt++)
                {
                    var before = Layout();
                    // The picture on the screen is up to two frames behind the positions of the windows.
                    Native.DwmFlush();
                    Native.DwmFlush();
                    if (picture != null) picture.Dispose();
                    picture = Grab(area);
                    var after = Layout();
                    var now = Hidden(after, allowed);
                    if (before.SequenceEqual(after))
                    {
                        hidden = now;
                        break;
                    }
                    hidden.AddRange(Hidden(before, allowed));
                    hidden.AddRange(now);
                }
                var masked = hidden.Select(part => Rectangle.Intersect(part, area)).Where(part => part.Width > 0 && part.Height > 0).ToList();
                using (var graphics = Graphics.FromImage(picture))
                using (var brush = new SolidBrush(Color.FromArgb(58, 62, 68)))
                {
                    foreach (var part in masked) graphics.FillRectangle(brush, part.X - area.X, part.Y - area.Y, part.Width, part.Height);
                }
                var size = MeowDesktop.Capture.Write(picture, new Rectangle(Point.Empty, picture.Size), p);
                return new Dictionary<string, object>
                {
                    { "image", Protocol.Size(size) }, { "region", Protocol.Rect(area) }, { "masked", masked.Count > 0 },
                    { "changed", Layout().Any(place => !known.Contains(place.Id)) }
                };
            }
            finally
            {
                if (picture != null) picture.Dispose();
            }
        }

        /// <summary>Brings a window to the front, as a click on its taskbar button does.</summary>
        public static object Activate(Params p)
        {
            Input.Check();
            var window = p.Window();
            if (Native.IsIconic(window)) Native.ShowWindowAsync(window, Native.Restore);
            Native.HoldForeground(false);
            Input.Nudge();
            Native.SetForegroundWindow(window);
            for (var timer = Stopwatch.StartNew(); timer.ElapsedMilliseconds < FrontWaitMs; Thread.Sleep(30))
            {
                if (Native.GetForegroundWindow() == window && !Native.IsIconic(window)) return new Dictionary<string, object> { { "front", true } };
            }
            return new Dictionary<string, object> { { "front", false } };
        }

        /// <summary>Minimizes the windows that are not in `keep`; returns them topmost first.</summary>
        public static object Hide(Params p)
        {
            var keep = new HashSet<string>(p.Texts("keep"));
            var hidden = new List<object>();
            foreach (var window in Windows.TopLevel())
            {
                if (keep.Contains(Windows.Id(window)) || Native.IsIconic(window)) continue;
                // A window without a minimize box, such as a dialog or a widget, might not come back.
                if (Native.GetWindow(window, Native.GwOwner) != IntPtr.Zero || (Native.Style(window) & 0x20000) == 0) continue;
                Native.ShowWindowAsync(window, Native.Minimize);
                hidden.Add(Windows.Id(window));
            }
            return new Dictionary<string, object> { { "hidden", hidden } };
        }

        /// <summary>Undoes `windows.hide`, except for windows the user has opened or closed since.</summary>
        public static object Restore(Params p)
        {
            foreach (var id in p.Texts("windowIds").Reverse())
            {
                var window = new IntPtr(long.Parse(id));
                if (!Native.IsWindow(window) || !Native.IsIconic(window)) continue;
                Native.ShowWindowAsync(window, Native.Restore);
                Thread.Sleep(30);
            }
            return new Dictionary<string, object>();
        }

        // ── What is on the screen ────────────────────────────────────────────

        static IEnumerable<IntPtr> Visible()
        {
            return Native.AllTopLevel().Where(window =>
            {
                if (!Native.IsWindowVisible(window) || Native.IsIconic(window) || Native.IsCloaked(window)) return false;
                // Drawings over the screen, such as Meow's own. They cover everything and take no clicks.
                if (Native.IsClickThrough(window)) return false;
                Rectangle bounds;
                try
                {
                    bounds = Native.WindowRect(window);
                }
                catch (Failure)
                {
                    return false;
                }
                return bounds.Width > 1 && bounds.Height > 1 && ShellPart(window) != "keyboard";
            });
        }

        /// <summary>
        /// The part of Windows itself the window is: `desktop`, `taskbar`, `start`, or `keyboard` for the invisible
        /// window of the touch keyboard. By program, because any program can use these class names.
        /// </summary>
        static string ShellPart(IntPtr window)
        {
            var exe = Native.ProcessPath(Native.ProcessId(window));
            if (string.Equals(exe, Path.Combine(WindowsDir, "explorer.exe"), StringComparison.OrdinalIgnoreCase))
            {
                var type = Native.ClassName(window);
                return type == "Progman" || type == "WorkerW" ? "desktop" : TaskbarClasses.Contains(type) ? "taskbar" : null;
            }
            if (!exe.StartsWith(Path.Combine(WindowsDir, "SystemApps") + "\\", StringComparison.OrdinalIgnoreCase)) return null;
            switch (Path.GetFileNameWithoutExtension(exe).ToLowerInvariant())
            {
                case "startmenuexperiencehost":
                case "searchhost":
                case "searchapp":
                    return "start";
                case "textinputhost":
                    return "keyboard";
                default:
                    return null;
            }
        }

        struct Place
        {
            public string Id;
            public Rectangle Area;
            public bool HidesAll;
        }

        static List<Place> Layout()
        {
            var places = new List<Place>();
            foreach (var window in Visible())
            {
                try
                {
                    // The shell's windows are larger than what they draw.
                    places.Add(new Place { Id = Windows.Id(window), Area = Native.VisibleRect(window), HidesAll = ShellPart(window) == null && Native.HidesAll(window) });
                }
                catch (Failure) { }
            }
            return places;
        }

        static List<Rectangle> Hidden(List<Place> layout, HashSet<string> allowed)
        {
            var covers = new List<Rectangle>();
            var hidden = new List<Rectangle>();
            foreach (var place in layout)
            {
                if (!allowed.Contains(place.Id))
                {
                    IEnumerable<Rectangle> parts = new[] { place.Area };
                    foreach (var cover in covers) parts = parts.SelectMany(part => Windows.Without(part, cover)).ToList();
                    hidden.AddRange(parts);
                }
                if (place.HidesAll) covers.Add(place.Area);
            }
            return hidden;
        }

        static Bitmap Grab(Rectangle area)
        {
            var picture = new Bitmap(area.Width, area.Height, PixelFormat.Format32bppRgb);
            try
            {
                using (var graphics = Graphics.FromImage(picture)) graphics.CopyFromScreen(area.Location, Point.Empty, area.Size);
                return picture;
            }
            catch (Exception)
            {
                picture.Dispose();
                throw new Failure("failed", "the screen cannot be captured now, for example because it is locked");
            }
        }

        /// <summary>Waits until the screen stands still, so that a menu or window has finished opening.</summary>
        static void Settle(Rectangle area, int limitMs)
        {
            if (limitMs <= 0) return;
            int[] last = null;
            for (var timer = Stopwatch.StartNew(); timer.ElapsedMilliseconds < limitMs; Thread.Sleep(SettlePauseMs))
            {
                var next = Sample(area);
                if (last != null && FrontIsShown() && Similar(last, next)) return;
                last = next;
            }
        }

        /// <summary>Start and Store apps are in front some time before they can be seen.</summary>
        static bool FrontIsShown()
        {
            var front = Native.GetForegroundWindow();
            return front != IntPtr.Zero && Native.IsWindowVisible(front) && !Native.IsCloaked(front);
        }

        static void WaitForFront()
        {
            for (var timer = Stopwatch.StartNew(); !FrontIsShown() && timer.ElapsedMilliseconds < OpenWaitMs; Thread.Sleep(20)) { }
        }

        static int[] Sample(Rectangle area)
        {
            using (var picture = Grab(area))
            using (var small = new Bitmap(Math.Max(1, area.Width / 8), Math.Max(1, area.Height / 8), PixelFormat.Format32bppRgb))
            {
                using (var graphics = Graphics.FromImage(small))
                {
                    graphics.InterpolationMode = InterpolationMode.NearestNeighbor;
                    graphics.DrawImage(picture, new Rectangle(Point.Empty, small.Size));
                }
                return MeowDesktop.Capture.Pixels(small, new Rectangle(Point.Empty, small.Size));
            }
        }

        /// <summary>A blinking caret or a clock does not count as movement.</summary>
        static bool Similar(int[] a, int[] b)
        {
            var different = 0;
            for (var i = 0; i < a.Length; i++) if (((a[i] ^ b[i]) & 0xF0F0F0) != 0) different++;
            return different <= a.Length / 1000;
        }

        /// <summary>False when the app does not tell in time.</summary>
        static bool PasswordHasFocus()
        {
            var password = false;
            var thread = new Thread(() =>
            {
                try
                {
                    password = Uia.Client.GetFocusedElement().CurrentIsPassword != 0;
                }
                catch (Exception) { }
            }) { IsBackground = true };
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
            thread.Join(FocusWaitMs);
            return password;
        }
    }
}
