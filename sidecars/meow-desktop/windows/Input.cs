using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

namespace MeowDesktop
{
    /// <summary>
    /// The real pointer and keyboard. Works only between `control.start` and `control.stop`; the user's Esc ends it
    /// at once, without waiting for Meow.
    /// </summary>
    static class Input
    {
        /// <summary>Marks our own events, so that every other Esc counts as the user's, also over a remote desktop.</summary>
        static readonly IntPtr Signature = new IntPtr(0x4D454F57);

        const uint Absolute = 0x8000, VirtualDesk = 0x4000, Moved = 0x1, Wheel = 0x800, SideWheel = 0x1000;
        const uint KeyUp = 0x2, Extended = 0x1, UnicodeKey = 0x4;
        const int Escape = 0x1B, Enter = 0x0D, Tab = 0x09;
        const int Notch = 120;
        const int CharsPerCheck = 8;

        static readonly HashSet<int> ExtendedKeys = new HashSet<int>
        {
            0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0x6F, 0xA3, 0xA5
        };

        static readonly object Gate = new object();
        static readonly List<int> HeldKeys = new List<int>();
        static string heldButton;

        static readonly object Lifecycle = new object();
        static readonly Native.HookProc Hook = OnKey;
        static volatile bool active;
        static Thread thread;
        static uint threadId;

        public static object Start(Params p)
        {
            lock (Lifecycle)
            {
                if (thread != null && active) return Empty();
                End();
                Failure failure = null;
                using (var ready = new ManualResetEvent(false))
                {
                    var next = new Thread(() => Guard(ready, reason => failure = reason)) { IsBackground = true };
                    next.Start();
                    ready.WaitOne();
                    if (failure != null) throw failure;
                    thread = next;
                }
                active = true;
                return Empty();
            }
        }

        public static object Stop(Params p)
        {
            lock (Lifecycle) End();
            return Empty();
        }

        /// <summary>Lets go of everything that is still pressed.</summary>
        public static void Release()
        {
            lock (Gate)
            {
                foreach (var key in Enumerable.Reverse(HeldKeys).ToList()) Try(() => Press(key, false));
                HeldKeys.Clear();
                if (heldButton != null) Try(() => Button(heldButton, false));
                heldButton = null;
            }
        }

        public static object Mouse(Params p)
        {
            return Smoothly(() =>
            {
                var at = At(p, "x", "y");
                switch (p.Text("action"))
                {
                    case "move":
                        Glide(at, 0);
                        break;
                    case "click":
                        Glide(at, 0);
                        Expect(p, at);
                        With(p, () =>
                        {
                            for (var i = 0; i < p.Int("count"); i++)
                            {
                                if (i > 0) Thread.Sleep(50);
                                Hold(p.Text("button"), true);
                                Thread.Sleep(25);
                                Hold(p.Text("button"), false);
                            }
                        });
                        break;
                    case "drag":
                        Glide(at, 0);
                        Expect(p, at);
                        With(p, () => Drag(p, At(p, "toX", "toY")));
                        break;
                    case "scroll":
                        Glide(at, 0);
                        Expect(p, at);
                        With(p, () => Turn(p.Text("direction"), p.Int("amount")));
                        break;
                    default:
                        throw new Failure("invalid", "unknown mouse action");
                }
            });
        }

        public static object Key(Params p)
        {
            var codes = p.Texts("codes").Select(int.Parse).ToList();
            ExpectForeground(p);
            Chord(codes, () =>
            {
                var hold = p.Has("holdMs") ? p.Int("holdMs") : 0;
                var timer = Stopwatch.StartNew();
                do
                {
                    Thread.Sleep(20);
                    Check();
                }
                while (timer.ElapsedMilliseconds < hold);
            });
            return Empty();
        }

        public static object Type(Params p)
        {
            var text = p.Text("text");
            for (var i = 0; i < text.Length; i++)
            {
                if (i % CharsPerCheck == 0)
                {
                    if (i > 0) Thread.Sleep(8);
                    ExpectForeground(p);
                }
                if (text[i] == '\n' || text[i] == '\t')
                {
                    ExpectForeground(p);
                    Chord(new List<int> { text[i] == '\n' ? Enter : Tab }, () => Thread.Sleep(20));
                    continue;
                }
                lock (Gate)
                {
                    Check();
                    Native.Send(Character(text[i], false), Character(text[i], true));
                }
            }
            return Empty();
        }

        /// <summary>
        /// Any input makes Windows accept that we choose the front window. This one moves the pointer by nothing.
        /// </summary>
        public static void Nudge()
        {
            Native.Send(MouseEvent(Moved, 0, 0, 0));
        }

        public static void Check()
        {
            if (!active) throw new Failure("stopped", "full control has ended");
        }

        // ── Lifetime ─────────────────────────────────────────────────────────

        static void End()
        {
            active = false;
            Release();
            if (thread == null) return;
            Native.PostThreadMessage(threadId, Native.WmQuit, IntPtr.Zero, IntPtr.Zero);
            thread.Join(1000);
            thread = null;
        }

        /// <summary>Holds the computer-wide lock and the hook. Windows frees both when the process dies.</summary>
        static void Guard(ManualResetEvent ready, Action<Failure> fail)
        {
            using (var mutex = new Mutex(false, @"Local\MeowDesktopFullControl"))
            {
                bool own;
                try
                {
                    own = mutex.WaitOne(0);
                }
                catch (AbandonedMutexException)
                {
                    own = true;
                }
                if (!own)
                {
                    fail(new Failure("busy", "another Meow is controlling the computer"));
                    ready.Set();
                    return;
                }
                var hook = Native.SetWindowsHookEx(Native.KeyboardHook, Hook, Native.GetModuleHandle(null), 0);
                if (hook == IntPtr.Zero) fail(new Failure("failed", "the Esc key could not be watched"));
                threadId = Native.GetCurrentThreadId();
                ready.Set();
                if (hook != IntPtr.Zero)
                {
                    Native.MessageLoop();
                    Native.UnhookWindowsHookEx(hook);
                }
                mutex.ReleaseMutex();
            }
        }

        static IntPtr OnKey(int code, IntPtr wide, IntPtr data)
        {
            if (code >= 0)
            {
                var key = (Native.KBDLLHOOKSTRUCT)Marshal.PtrToStructure(data, typeof(Native.KBDLLHOOKSTRUCT));
                if (key.Key == Escape && key.Extra != Signature)
                {
                    if (active)
                    {
                        active = false;
                        ThreadPool.QueueUserWorkItem(state =>
                        {
                            Release();
                            Program.Emit("escape");
                            // Meow normally does this itself. If it hangs, the user must get Esc back.
                            Thread.Sleep(1000);
                            lock (Lifecycle) if (!active) End();
                        });
                    }
                    return new IntPtr(1);
                }
            }
            return Native.CallNextHookEx(IntPtr.Zero, code, wide, data);
        }

        // ── Pointer ──────────────────────────────────────────────────────────

        static object Smoothly(Action work)
        {
            Native.timeBeginPeriod(1);
            try
            {
                work();
                return Empty();
            }
            finally
            {
                Native.timeEndPeriod(1);
            }
        }

        static void Glide(Point to, int atLeastMs)
        {
            var from = Native.Cursor;
            var distance = Math.Sqrt(Math.Pow(to.X - from.X, 2) + Math.Pow(to.Y - from.Y, 2));
            if (distance >= 1)
            {
                var duration = Math.Max(atLeastMs, Math.Min(420, 90 + distance * 0.35));
                var timer = Stopwatch.StartNew();
                while (timer.ElapsedMilliseconds < duration)
                {
                    var t = timer.ElapsedMilliseconds / duration;
                    var eased = t * t * (3 - 2 * t);
                    MoveTo(new Point((int)(from.X + (to.X - from.X) * eased), (int)(from.Y + (to.Y - from.Y) * eased)));
                    Thread.Sleep(7);
                }
            }
            MoveTo(to);
            // The scale of absolute input can be off by one pixel.
            if (Native.Cursor != to) Native.Cursor = to;
            Thread.Sleep(15);
        }

        static void MoveTo(Point point)
        {
            Check();
            var desktop = Native.Desktop();
            var x = (int)(((point.X - desktop.X) * 65536L + desktop.Width / 2) / desktop.Width);
            var y = (int)(((point.Y - desktop.Y) * 65536L + desktop.Height / 2) / desktop.Height);
            Native.Send(MouseEvent(Moved | Absolute | VirtualDesk, x, y, 0));
        }

        static void Drag(Params p, Point to)
        {
            Hold("left", true);
            Thread.Sleep(80);
            Glide(to, 300);
            var end = Windows.Id(Native.RootAt(to));
            // A window that is dragged is below the pointer itself.
            if (end != p.Text("expect") && end != p.Text("expectEnd"))
            {
                Chord(new List<int> { Escape }, () => Thread.Sleep(20));
                Hold("left", false);
                throw Changed();
            }
            Thread.Sleep(60);
            Hold("left", false);
        }

        static void Turn(string direction, int amount)
        {
            var side = direction == "left" || direction == "right";
            var step = direction == "up" || direction == "right" ? Notch : -Notch;
            for (var i = 0; i < amount; i++)
            {
                Check();
                Native.Send(MouseEvent(side ? SideWheel : Wheel, 0, 0, step));
                Thread.Sleep(15);
            }
        }

        static void Hold(string button, bool down)
        {
            lock (Gate)
            {
                if (down) Check();
                // Esc has already let go of it.
                else if (heldButton == null) return;
                Button(button, down);
                heldButton = down ? button : null;
            }
        }

        static void Button(string button, bool down)
        {
            var left = button == "left";
            if (button != "middle" && Native.ButtonsSwapped) left = !left;
            var flag = button == "middle" ? 0x20u : left ? 0x2u : 0x8u;
            Native.Send(MouseEvent(down ? flag : flag << 1, 0, 0, 0));
        }

        static Native.INPUT MouseEvent(uint flags, int x, int y, int data)
        {
            return new Native.INPUT { Type = 0, Mouse = new Native.MOUSEINPUT { X = x, Y = y, Data = data, Flags = flags, Extra = Signature } };
        }

        // ── Keyboard ─────────────────────────────────────────────────────────

        static void With(Params p, Action work)
        {
            Chord(p.Has("modifiers") ? p.Texts("modifiers").Select(int.Parse).ToList() : new List<int>(), work);
        }

        static void Chord(List<int> codes, Action work)
        {
            try
            {
                foreach (var code in codes)
                {
                    lock (Gate)
                    {
                        Check();
                        Press(code, true);
                        HeldKeys.Add(code);
                    }
                }
                work();
            }
            finally
            {
                lock (Gate)
                {
                    foreach (var code in Enumerable.Reverse(codes)) if (HeldKeys.Remove(code)) Press(code, false);
                }
            }
        }

        static void Press(int code, bool down)
        {
            Native.Send(new Native.INPUT
            {
                Type = 1,
                Keyboard = new Native.KEYBDINPUT
                {
                    Key = (ushort)code,
                    Scan = (ushort)Native.ScanCode(code),
                    Flags = (down ? 0 : KeyUp) | (ExtendedKeys.Contains(code) ? Extended : 0),
                    Extra = Signature
                }
            });
        }

        static Native.INPUT Character(char character, bool up)
        {
            return new Native.INPUT
            {
                Type = 1,
                Keyboard = new Native.KEYBDINPUT { Scan = character, Flags = UnicodeKey | (up ? KeyUp : 0), Extra = Signature }
            };
        }

        // ── Meow decided about one window; the input must not reach another ──

        static void Expect(Params p, Point at)
        {
            if (Windows.Id(Native.RootAt(at)) != p.Text("expect")) throw Changed();
        }

        static void ExpectForeground(Params p)
        {
            Check();
            if (p.Has("expect") && Windows.Id(Native.GetForegroundWindow()) != p.Text("expect")) throw Changed();
        }

        static Failure Changed()
        {
            return new Failure("changed", "another window came to the front");
        }

        static Point At(Params p, string x, string y)
        {
            var point = new Point(p.Int(x), p.Int(y));
            if (!Native.Displays().Any(display => display.Bounds.Contains(point))) throw new Failure("invalid", "the point is outside the screen");
            return point;
        }

        static void Try(Action work)
        {
            try
            {
                work();
            }
            catch (Failure) { }
        }

        static object Empty()
        {
            return new Dictionary<string, object>();
        }
    }
}
