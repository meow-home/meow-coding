using System;
using System.Collections.Generic;
using System.Drawing;

namespace MeowDesktop
{
    static class Overlay
    {
        static readonly IntPtr Top = IntPtr.Zero, NotTopmost = new IntPtr(-2);

        /// <summary>
        /// Keeps Meow's drawing over a window and directly above it, so that whatever covers the window covers the
        /// drawing too. Meow calls this repeatedly, because the user moves windows.
        /// </summary>
        public static object Place(Params p)
        {
            var window = p.Window();
            var overlay = p.Window("overlayId");
            if (!Native.IsClickThrough(overlay)) throw new Failure("invalid", "overlayId is not an overlay");

            var visible = Native.IsWindowVisible(window) && !Native.IsIconic(window) && !Native.IsCloaked(window) && !Windows.IsCovered(window);
            var offset = Point.Empty;
            if (visible)
            {
                var area = Native.VisibleRect(window);
                var origin = Native.WindowRect(window).Location;
                offset = new Point(area.X - origin.X, area.Y - origin.Y);
                var after = PlaceAbove(window, overlay);
                if (after != null || Native.WindowRect(overlay) != area) Native.Move(overlay, area, after);
            }
            return new Dictionary<string, object>
            {
                { "visible", visible },
                { "offset", new Dictionary<string, object> { { "x", offset.X }, { "y", offset.Y } } }
            };
        }

        /// <summary>The window to insert the overlay behind, or null when it is in its place.</summary>
        static IntPtr? PlaceAbove(IntPtr window, IntPtr overlay)
        {
            var above = Native.GetWindow(window, Native.GwPrevious);
            if (above == overlay) return null;
            // Behind a window that stays on top, the overlay would become one too and cover other apps.
            if (above == IntPtr.Zero || (Native.IsTopmost(above) && !Native.IsTopmost(window)))
            {
                return Native.IsTopmost(overlay) && !Native.IsTopmost(window) ? NotTopmost : Top;
            }
            return above;
        }
    }
}
