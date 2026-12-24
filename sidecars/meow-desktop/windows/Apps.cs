using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;

namespace MeowDesktop
{
    static class Apps
    {
        const string Folder = "shell:AppsFolder";
        const int WindowWaitMs = 4000;
        const int SettleMs = 300;

        /// <summary>Everything in the Start menu's "All apps" list.</summary>
        public static object Installed(Params p)
        {
            var apps = new List<object>();
            dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
            foreach (dynamic item in shell.NameSpace(Folder).Items())
            {
                var app = new Dictionary<string, object> { { "appId", (string)item.Path }, { "name", (string)item.Name } };
                Add(app, "target", item.ExtendedProperty("System.Link.TargetParsingPath") as string);
                Add(app, "arguments", item.ExtendedProperty("System.Link.Arguments") as string);
                apps.Add(app);
            }
            return new Dictionary<string, object> { { "apps", apps } };
        }

        public static object Launch(Params p)
        {
            var before = new HashSet<IntPtr>(Windows.TopLevel());
            Native.HoldForeground(true);
            try
            {
                Native.Open(Folder + "\\" + p.Text("appId"));

                // An app that is already running may open no new window.
                var timer = Stopwatch.StartNew();
                while (timer.ElapsedMilliseconds < WindowWaitMs && Windows.TopLevel().All(before.Contains)) Thread.Sleep(100);
                Thread.Sleep(SettleMs);
            }
            finally
            {
                Native.HoldForeground(false);
            }
            // The user may have switched windows meanwhile; only a window that is new was brought up by the app.
            var foreground = Native.GetForegroundWindow();
            return new Dictionary<string, object>
            {
                { "foregroundChanged", foreground != IntPtr.Zero && !before.Contains(foreground) && Windows.TopLevel().Contains(foreground) }
            };
        }

        static void Add(Dictionary<string, object> target, string key, string value)
        {
            if (!string.IsNullOrEmpty(value)) target[key] = value;
        }
    }
}
