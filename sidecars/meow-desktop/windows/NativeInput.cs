using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;

namespace MeowDesktop
{
    /// <summary>Win32 for full control: the real pointer and keyboard, monitors and the keyboard hook.</summary>
    static partial class Native
    {
        public const int KeyboardHook = 13;
        public const int WmQuit = 0x12;
        public const int Minimize = 7, Restore = 9;
        const uint RootAncestor = 2;

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int X, Y, Data;
            public uint Flags, Time;
            public IntPtr Extra;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort Key, Scan;
            public uint Flags, Time;
            public IntPtr Extra;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct INPUT
        {
            [FieldOffset(0)] public uint Type;
            [FieldOffset(8)] public MOUSEINPUT Mouse;
            [FieldOffset(8)] public KEYBDINPUT Keyboard;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KBDLLHOOKSTRUCT
        {
            public uint Key, Scan, Flags, Time;
            public IntPtr Extra;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct MSG
        {
            public IntPtr Window;
            public uint Message;
            public IntPtr Wide, Data;
            public uint Time;
            public POINT Point;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct MONITORINFO
        {
            public int Size;
            public RECT Monitor, Work;
            public uint Flags;
        }

        public class Display
        {
            public string Id;
            public Rectangle Bounds;
            public bool Primary;
        }

        public delegate IntPtr HookProc(int code, IntPtr wide, IntPtr data);
        delegate bool MonitorProc(IntPtr monitor, IntPtr dc, IntPtr rect, IntPtr data);

        [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
        [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT point);
        [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT point);
        [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint kind);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string type, string title);
        [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorProc callback, IntPtr data);
        [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
        [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr window, out uint color, out byte alpha, out uint flags);
        [DllImport("user32.dll")] static extern int GetWindowRgnBox(IntPtr window, out RECT rect);
        [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr SetWindowsHookEx(int kind, HookProc callback, IntPtr module, uint thread);
        [DllImport("user32.dll")] public static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wide, IntPtr data);
        [DllImport("user32.dll")] static extern int GetMessage(out MSG message, IntPtr window, uint from, uint to);
        [DllImport("user32.dll")] public static extern bool PostThreadMessage(uint thread, int message, IntPtr wide, IntPtr data);
        [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int how);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetModuleHandle(string name);
        [DllImport("dwmapi.dll")] public static extern int DwmFlush();
        [DllImport("winmm.dll")] public static extern uint timeBeginPeriod(uint ms);
        [DllImport("winmm.dll")] public static extern uint timeEndPeriod(uint ms);

        public static Point Cursor
        {
            get
            {
                POINT point;
                GetCursorPos(out point);
                return new Point(point.X, point.Y);
            }
            set { SetCursorPos(value.X, value.Y); }
        }

        public static bool ButtonsSwapped
        {
            get { return GetSystemMetrics(23) != 0; }
        }

        public static void Send(params INPUT[] inputs)
        {
            if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) != inputs.Length)
            {
                throw new Failure("failed", "Windows did not accept the input");
            }
        }

        /// <summary>The top-level window that gets a click at the point.</summary>
        public static IntPtr RootAt(Point point)
        {
            var window = WindowFromPoint(new POINT { X = point.X, Y = point.Y });
            return window == IntPtr.Zero ? window : GetAncestor(window, RootAncestor);
        }

        /// <summary>
        /// Topmost first. Unlike EnumWindows this includes Start and other windows of the Windows shell.
        /// </summary>
        public static List<IntPtr> AllTopLevel()
        {
            var windows = new List<IntPtr>();
            var seen = new HashSet<IntPtr>();
            for (var next = FindWindowEx(IntPtr.Zero, IntPtr.Zero, null, null);
                next != IntPtr.Zero && seen.Add(next);
                next = FindWindowEx(IntPtr.Zero, next, null, null))
            {
                windows.Add(next);
            }
            return windows;
        }

        /// <summary>Whether nothing behind the window shines through, also when it is layered.</summary>
        public static bool HidesAll(IntPtr window)
        {
            RECT box;
            if (GetWindowRgnBox(window, out box) != 0) return false;
            if ((GetWindowLong(window, -20) & 0x80000) == 0) return true;
            uint color, flags;
            byte alpha;
            return GetLayeredWindowAttributes(window, out color, out alpha, out flags) && flags == 2 && alpha == 255;
        }

        public static List<Display> Displays()
        {
            var displays = new List<Display>();
            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (monitor, dc, rect, data) =>
            {
                var info = new MONITORINFO { Size = Marshal.SizeOf(typeof(MONITORINFO)) };
                if (GetMonitorInfo(monitor, ref info))
                {
                    displays.Add(new Display { Bounds = info.Monitor.ToRectangle(), Primary = (info.Flags & 1) != 0 });
                }
                return true;
            }, IntPtr.Zero);
            // Numbered from left to right, so that the number means the same in every call.
            displays.Sort((a, b) => a.Bounds.X != b.Bounds.X ? a.Bounds.X.CompareTo(b.Bounds.X) : a.Bounds.Y.CompareTo(b.Bounds.Y));
            for (var i = 0; i < displays.Count; i++) displays[i].Id = (i + 1).ToString();
            return displays;
        }

        /// <summary>Runs until the thread gets WM_QUIT. Windows calls a low-level hook only from such a loop.</summary>
        public static void MessageLoop()
        {
            MSG message;
            while (GetMessage(out message, IntPtr.Zero, 0, 0) > 0) { }
        }
    }
}
