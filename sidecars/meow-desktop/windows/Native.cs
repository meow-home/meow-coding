using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;

namespace MeowDesktop
{
    static partial class Native
    {
        public const int DwmExtendedFrameBounds = 9;
        public const int DwmCloaked = 14;
        public const uint PwRenderFullContent = 2;
        public const uint GwOwner = 4, GwPrevious = 3;
        public const int ShowNoActivate = 4;
        const uint SendTimeoutMs = 3000;

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left, Top, Right, Bottom;

            public Rectangle ToRectangle()
            {
                return Rectangle.FromLTRB(Left, Top, Right, Bottom);
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X, Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct LASTINPUTINFO
        {
            public uint Size;
            public uint Time;
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct SHELLEXECUTEINFO
        {
            public int Size;
            public uint Mask;
            public IntPtr Window;
            public string Verb;
            public string File;
            public string Parameters;
            public string Directory;
            public int Show;
            public IntPtr Instance;
            public IntPtr IdList;
            public string Class;
            public IntPtr ClassKey;
            public uint HotKey;
            public IntPtr Icon;
            public IntPtr Process;
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        struct PROPERTYKEY
        {
            public Guid Format;
            public int Id;
        }

        [StructLayout(LayoutKind.Explicit, Size = 24)]
        struct PROPVARIANT
        {
            [FieldOffset(0)] public ushort Type;
            [FieldOffset(8)] public IntPtr Pointer;
        }

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IPropertyStore
        {
            void GetCount(out uint count);
            void GetAt(uint index, out PROPERTYKEY key);
            void GetValue(ref PROPERTYKEY key, out PROPVARIANT value);
            void SetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
            void Commit();
        }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        struct MENUITEMINFO
        {
            public int Size;
            public uint Mask;
            public uint Type;
            public uint State;
            public uint Id;
            public IntPtr Submenu;
            public IntPtr Checked;
            public IntPtr Unchecked;
            public IntPtr Data;
            public IntPtr Text;
            public uint Length;
            public IntPtr Bitmap;
        }

        public class MenuItem
        {
            public string Text;
            public uint Id;
            public bool Enabled;
            public IntPtr Submenu;
        }

        public delegate bool EnumWindowsProc(IntPtr window, IntPtr data);

        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr data);
        [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr data);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr window);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
        [DllImport("user32.dll")] static extern bool LockSetForegroundWindow(uint code);
        [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint relation);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr window);
        [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr window);
        [DllImport("user32.dll")] static extern IntPtr GetNextDlgGroupItem(IntPtr dialog, IntPtr control, bool previous);
        [DllImport("user32.dll")] public static extern IntPtr GetMenu(IntPtr window);
        [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMenuItemInfo(IntPtr menu, uint index, bool byPosition, ref MENUITEMINFO info);
        [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
        [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint MapVirtualKey(uint code, uint kind);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool PostMessage(IntPtr window, int message, IntPtr wide, IntPtr data);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr wide, IntPtr data, uint flags, uint timeout, out IntPtr result);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr wide, string data, uint flags, uint timeout, out IntPtr result);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, int message, IntPtr wide, StringBuilder data, uint flags, uint timeout, out IntPtr result);
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out RECT rect);
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out RECT rect);
        [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr window, ref POINT point);
        [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
        [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out RECT value, int size);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ShellExecuteEx(ref SHELLEXECUTEINFO info);
        [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr window, ref Guid id, out IPropertyStore store);
        [DllImport("ole32.dll")] static extern int PropVariantClear(ref PROPVARIANT value);
        [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder name, ref int size);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr process, ref int size, StringBuilder id);
        [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
        [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr data, int size, out int needed);
        [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
        [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);

        public static Rectangle WindowRect(IntPtr window)
        {
            RECT rect;
            if (!GetWindowRect(window, out rect)) throw new Failure("gone", "the window is closed");
            return rect.ToRectangle();
        }

        /// <summary>The window without its invisible resize border, on the screen.</summary>
        public static Rectangle VisibleRect(IntPtr window)
        {
            RECT rect;
            var bounds = WindowRect(window);
            if (DwmGetWindowAttribute(window, DwmExtendedFrameBounds, out rect, Marshal.SizeOf(typeof(RECT))) != 0) return bounds;
            var visible = Rectangle.Intersect(bounds, rect.ToRectangle());
            return visible.IsEmpty ? bounds : visible;
        }

        /// <summary>The content area, on the screen.</summary>
        public static Rectangle ClientRect(IntPtr window)
        {
            RECT rect;
            var origin = new POINT();
            GetClientRect(window, out rect);
            ClientToScreen(window, ref origin);
            return new Rectangle(origin.X, origin.Y, rect.Right, rect.Bottom);
        }

        /// <summary>
        /// Stops apps from bringing their windows forward by themselves, for example when a dialog closes. Windows
        /// lifts the lock as soon as the user switches windows.
        /// </summary>
        public static bool HoldForeground(bool hold)
        {
            return LockSetForegroundWindow(hold ? 1u : 2u);
        }

        /// <summary>The area of all monitors.</summary>
        public static Rectangle Desktop()
        {
            return new Rectangle(GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));
        }

        /// <summary>Whether the window hides what is behind it.</summary>
        public static bool IsOpaque(IntPtr window)
        {
            const int SeeThrough = 0x80000 | 0x20; // WS_EX_LAYERED, WS_EX_TRANSPARENT
            return IsWindowVisible(window) && !IsIconic(window) && !IsCloaked(window) && (GetWindowLong(window, -20) & SeeThrough) == 0;
        }

        /// <summary>Whether clicks go through the window.</summary>
        public static bool IsClickThrough(IntPtr window)
        {
            return (GetWindowLong(window, -20) & 0x20) != 0;
        }

        public static bool IsTopmost(IntPtr window)
        {
            return (GetWindowLong(window, -20) & 0x8) != 0;
        }

        /// <summary>Moves a window without activating it. Without `after` it keeps its place in the stacking order.</summary>
        public static void Move(IntPtr window, Rectangle area, IntPtr? after)
        {
            const uint NoZOrder = 0x4, NoActivate = 0x10, NoOwnerZOrder = 0x200, Async = 0x4000;
            var flags = NoActivate | NoOwnerZOrder | Async | (after == null ? NoZOrder : 0);
            SetWindowPos(window, after ?? IntPtr.Zero, area.X, area.Y, area.Width, area.Height, flags);
        }

        public static bool IsCloaked(IntPtr window)
        {
            int cloaked;
            return DwmGetWindowAttribute(window, DwmCloaked, out cloaked, 4) == 0 && cloaked != 0;
        }

        public static string Title(IntPtr window)
        {
            var text = new StringBuilder(512);
            GetWindowText(window, text, text.Capacity);
            return text.ToString();
        }

        public static string ClassName(IntPtr window)
        {
            var text = new StringBuilder(256);
            GetClassName(window, text, text.Capacity);
            return text.ToString();
        }

        public static uint ProcessId(IntPtr window)
        {
            uint id;
            GetWindowThreadProcessId(window, out id);
            return id;
        }

        public static long IdleMs()
        {
            var info = new LASTINPUTINFO { Size = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO)) };
            GetLastInputInfo(ref info);
            return unchecked((uint)Environment.TickCount - info.Time);
        }

        public static string ProcessPath(uint processId)
        {
            return WithProcess(processId, "", process =>
            {
                var size = 1024;
                var name = new StringBuilder(size);
                return QueryFullProcessImageName(process, 0, name, ref size) ? name.ToString() : "";
            });
        }

        /// <summary>App id of a process that belongs to a Store package, or null.</summary>
        public static string ProcessAppId(uint processId)
        {
            return WithProcess(processId, null, process =>
            {
                var size = 512;
                var id = new StringBuilder(size);
                return GetApplicationUserModelId(process, ref size, id) == 0 ? id.ToString() : null;
            });
        }

        /// <summary>App id that a window declares, or null.</summary>
        public static string WindowAppId(IntPtr window)
        {
            var id = typeof(IPropertyStore).GUID;
            IPropertyStore store;
            if (SHGetPropertyStoreForWindow(window, ref id, out store) != 0) return null;
            try
            {
                var key = new PROPERTYKEY { Format = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), Id = 5 };
                PROPVARIANT value;
                store.GetValue(ref key, out value);
                var text = value.Type == 31 ? Marshal.PtrToStringUni(value.Pointer) : null;
                PropVariantClear(ref value);
                return text;
            }
            finally
            {
                Marshal.ReleaseComObject(store);
            }
        }

        /// <summary>
        /// Whether Windows blocks us from controlling the process. A process we may not even ask counts as such.
        /// </summary>
        public static bool IsElevated(uint processId)
        {
            return WithProcess(processId, true, process => IntegrityLevel(process) > IntegrityLevel(GetCurrentProcess()));
        }

        /// <summary>Opens an app or document without bringing it to the front.</summary>
        public static void Open(string file)
        {
            var info = new SHELLEXECUTEINFO
            {
                Size = Marshal.SizeOf(typeof(SHELLEXECUTEINFO)),
                Mask = 0x400, // SEE_MASK_FLAG_NO_UI
                File = file,
                Show = ShowNoActivate
            };
            if (!ShellExecuteEx(ref info)) throw new Failure("failed", "Windows could not start the app (error " + Marshal.GetLastWin32Error() + ")");
        }

        public static int Style(IntPtr window)
        {
            return GetWindowLong(window, -16);
        }

        public static uint ScanCode(int key)
        {
            return MapVirtualKey((uint)key, 0);
        }

        public static void Post(IntPtr window, int message, long wide, long data)
        {
            if (!PostMessage(window, message, new IntPtr(wide), new IntPtr(data))) throw new Failure("failed", "the app did not accept the message");
        }

        public static void Send(IntPtr window, int message, long wide, long data)
        {
            IntPtr result;
            if (SendMessageTimeout(window, message, new IntPtr(wide), new IntPtr(data), 2, SendTimeoutMs, out result) == IntPtr.Zero) throw Silent();
        }

        public static void Send(IntPtr window, int message, long wide, string text)
        {
            IntPtr result;
            if (SendMessageTimeout(window, message, new IntPtr(wide), text, 2, SendTimeoutMs, out result) == IntPtr.Zero) throw Silent();
        }

        public static int Ask(IntPtr window, int message)
        {
            IntPtr result;
            if (SendMessageTimeout(window, message, IntPtr.Zero, IntPtr.Zero, 2, SendTimeoutMs, out result) == IntPtr.Zero) throw Silent();
            return (int)result;
        }

        /// <summary>The radio buttons that exclude each other, including the given one.</summary>
        public static List<IntPtr> ButtonGroup(IntPtr button)
        {
            var group = new List<IntPtr> { button };
            var parent = GetParent(button);
            for (var next = GetNextDlgGroupItem(parent, button, false);
                next != IntPtr.Zero && !group.Contains(next) && (Style(next) & 0xF) == 9 && ClassName(next) == ClassName(button);
                next = GetNextDlgGroupItem(parent, next, false))
            {
                group.Add(next);
            }
            return group;
        }

        public static string ControlText(IntPtr window)
        {
            IntPtr length;
            if (SendMessageTimeout(window, 0x0E, IntPtr.Zero, IntPtr.Zero, 2, SendTimeoutMs, out length) == IntPtr.Zero) throw Silent();
            var text = new StringBuilder((int)length + 1);
            SendMessageTimeout(window, 0x0D, new IntPtr(text.Capacity), text, 2, SendTimeoutMs, out length);
            return text.ToString();
        }

        public static List<MenuItem> MenuItems(IntPtr menu)
        {
            var items = new List<MenuItem>();
            var count = GetMenuItemCount(menu);
            for (uint i = 0; i < count; i++)
            {
                // State, id, submenu and text.
                var info = new MENUITEMINFO { Size = Marshal.SizeOf(typeof(MENUITEMINFO)), Mask = 0x47 };
                if (!GetMenuItemInfo(menu, i, true, ref info)) continue;
                var text = "";
                if (info.Length > 0)
                {
                    info.Length++;
                    info.Text = Marshal.AllocHGlobal((int)info.Length * 2);
                    try
                    {
                        if (GetMenuItemInfo(menu, i, true, ref info)) text = Marshal.PtrToStringUni(info.Text);
                    }
                    finally
                    {
                        Marshal.FreeHGlobal(info.Text);
                    }
                }
                items.Add(new MenuItem { Text = text, Id = info.Id, Enabled = (info.State & 3) == 0, Submenu = info.Submenu });
            }
            return items;
        }

        static Failure Silent()
        {
            return new Failure("timeout", "app not responding");
        }

        static int IntegrityLevel(IntPtr process)
        {
            const int Unknown = int.MaxValue;
            IntPtr token;
            if (!OpenProcessToken(process, 8, out token)) return Unknown;
            var data = IntPtr.Zero;
            try
            {
                int size;
                GetTokenInformation(token, 25, IntPtr.Zero, 0, out size);
                data = Marshal.AllocHGlobal(size);
                if (!GetTokenInformation(token, 25, data, size, out size)) return Unknown;
                var sid = Marshal.ReadIntPtr(data);
                var last = Marshal.ReadByte(GetSidSubAuthorityCount(sid)) - 1;
                return Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)last));
            }
            finally
            {
                Marshal.FreeHGlobal(data);
                CloseHandle(token);
            }
        }

        static T WithProcess<T>(uint processId, T denied, Func<IntPtr, T> read)
        {
            var process = OpenProcess(0x1000, false, processId); // PROCESS_QUERY_LIMITED_INFORMATION
            if (process == IntPtr.Zero) return denied;
            try
            {
                return read(process);
            }
            finally
            {
                CloseHandle(process);
            }
        }
    }
}
