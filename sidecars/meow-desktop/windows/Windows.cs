using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;

namespace MeowDesktop
{
    static class Windows
    {
        static readonly Dictionary<string, FileVersionInfo> Versions = new Dictionary<string, FileVersionInfo>(StringComparer.OrdinalIgnoreCase);

        /// <summary>The desktop and the taskbar are windows too, but not ones of an app.</summary>
        static readonly HashSet<string> ShellClasses = new HashSet<string>
        {
            "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "tooltips_class32"
        };

        public static object List(Params p)
        {
            var windows = new List<object>();
            foreach (var window in TopLevel()) windows.Add(Describe(window));
            var result = new Dictionary<string, object> { { "windows", windows }, { "idleMs", Native.IdleMs() } };
            var foreground = Native.GetForegroundWindow();
            if (foreground != IntPtr.Zero) result["foreground"] = Id(foreground);
            return result;
        }

        /// <summary>Windows a user can see, topmost first.</summary>
        public static List<IntPtr> TopLevel()
        {
            var windows = new List<IntPtr>();
            Native.EnumWindows((window, data) =>
            {
                if (IsAppWindow(window)) windows.Add(window);
                return true;
            }, IntPtr.Zero);
            return windows;
        }

        public static string Id(IntPtr window)
        {
            return window.ToInt64().ToString();
        }

        /// <summary>Whether no part of the window can be seen, by the rule Chromium uses to stop drawing.</summary>
        public static bool IsCovered(IntPtr window)
        {
            var visible = new List<Rectangle> { Rectangle.Intersect(Native.VisibleRect(window), Native.Desktop()) };
            Native.EnumWindows((other, data) =>
            {
                if (other == window) return false;
                if (Native.IsOpaque(other)) visible = visible.SelectMany(part => Without(part, Native.VisibleRect(other))).ToList();
                return true;
            }, IntPtr.Zero);
            return visible.All(part => part.Width <= 0 || part.Height <= 0);
        }

        /// <summary>What is left of an area when a rectangle is cut out of it.</summary>
        public static IEnumerable<Rectangle> Without(Rectangle area, Rectangle cut)
        {
            cut.Intersect(area);
            if (cut.Width <= 0 || cut.Height <= 0) return new[] { area };
            return new[]
            {
                Rectangle.FromLTRB(area.Left, area.Top, area.Right, cut.Top),
                Rectangle.FromLTRB(area.Left, cut.Bottom, area.Right, area.Bottom),
                Rectangle.FromLTRB(area.Left, cut.Top, cut.Left, cut.Bottom),
                Rectangle.FromLTRB(cut.Right, cut.Top, area.Right, cut.Bottom)
            }.Where(part => part.Width > 0 && part.Height > 0);
        }

        static bool IsAppWindow(IntPtr window)
        {
            if (!Native.IsWindowVisible(window) || Native.IsCloaked(window)) return false;
            var type = Native.ClassName(window);
            if (ShellClasses.Contains(type)) return false;
            var size = Native.WindowRect(window).Size;
            if (size.Width <= 1 || size.Height <= 1) return false;
            // An untitled window is interesting only as a menu or as part of another one.
            return type == "#32768" || Native.Title(window) != "" || Native.GetWindow(window, Native.GwOwner) != IntPtr.Zero;
        }

        public static Dictionary<string, object> Describe(IntPtr window)
        {
            var process = Native.ProcessId(window);
            var type = Native.ClassName(window);
            string appId = null;
            if (type == "ApplicationFrameWindow")
            {
                // The frame of a Store app belongs to a Windows process; the app itself is the window inside it.
                var content = AppInFrame(window, process);
                if (content != 0) process = content;
                appId = Native.WindowAppId(window);
            }
            if (appId == null) appId = Native.ProcessAppId(process);

            var exe = Native.ProcessPath(process);
            var owner = Native.GetWindow(window, Native.GwOwner);
            var result = new Dictionary<string, object>
            {
                { "id", Id(window) },
                { "title", Native.Title(window) },
                { "bounds", Protocol.Rect(Native.WindowRect(window)) },
                { "minimized", Native.IsIconic(window) },
                { "modal", owner != IntPtr.Zero && !Native.IsWindowEnabled(owner) },
                { "pid", process },
                { "exe", exe },
                { "elevated", Native.IsElevated(process) },
                { "console", type == "ConsoleWindowClass" }
            };
            if (owner != IntPtr.Zero) result["owner"] = Id(owner);
            if (appId != null) result["appId"] = appId;
            var version = Version(exe);
            if (version != null)
            {
                Add(result, "description", version.FileDescription);
                Add(result, "originalName", version.OriginalFilename);
                Add(result, "product", version.ProductName);
                Add(result, "publisher", version.CompanyName);
            }
            return result;
        }

        static uint AppInFrame(IntPtr frame, uint frameProcess)
        {
            uint found = 0;
            Native.EnumChildWindows(frame, (child, data) =>
            {
                var process = Native.ProcessId(child);
                if (process == frameProcess) return true;
                found = process;
                return false;
            }, IntPtr.Zero);
            return found;
        }

        static FileVersionInfo Version(string exe)
        {
            if (exe == "") return null;
            FileVersionInfo version;
            if (Versions.TryGetValue(exe, out version)) return version;
            try
            {
                version = FileVersionInfo.GetVersionInfo(exe);
            }
            catch (IOException)
            {
                version = null;
            }
            Versions[exe] = version;
            return version;
        }

        static void Add(Dictionary<string, object> target, string key, string value)
        {
            if (!string.IsNullOrWhiteSpace(value)) target[key] = value.Trim();
        }
    }
}
