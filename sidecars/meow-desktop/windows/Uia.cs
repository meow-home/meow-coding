using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using Interop.UIAutomationClient;

namespace MeowDesktop
{
    /// <summary>
    /// UI Automation through its COM interface. The one in System.Windows.Automation gives every control the focus
    /// before acting on it, which brings the window to the front while the user types elsewhere.
    /// </summary>
    static class Uia
    {
        public const int InvokePattern = 10000, ValuePattern = 10002, ScrollPattern = 10004, ExpandCollapsePattern = 10005,
            SelectionItemPattern = 10010, TogglePattern = 10015;

        public const int ControlType = 30003, Name = 30005, ClassName = 30012, IsEnabled = 30010, IsOffscreen = 30022,
            IsPassword = 30019, FrameworkId = 30024, BoundingRectangle = 30001, IsScrollPatternAvailable = 30037,
            IsSelected = 30079, ToggleState = 30086;

        public const int Button = 50000, CheckBox = 50002, ComboBox = 50003, Edit = 50004, Hyperlink = 50005, ListItem = 50007,
            MenuBar = 50010, MenuItem = 50011, RadioButton = 50013, Slider = 50015, Spinner = 50016, TabItem = 50019,
            TreeItem = 50024, DataItem = 50029, Document = 50030, SplitButton = 50031, HeaderItem = 50035;

        /// <summary>In the order of the control type ids, from 50000.</summary>
        static readonly string[] Roles =
        {
            "button", "calendar", "checkbox", "combobox", "edit", "link", "image", "listitem", "list", "menu", "menubar",
            "menuitem", "progressbar", "radio", "scrollbar", "slider", "spinner", "statusbar", "tablist", "tab", "text",
            "toolbar", "tooltip", "tree", "treeitem", "custom", "group", "thumb", "grid", "row", "document", "splitbutton",
            "window", "pane", "header", "headeritem", "table", "titlebar", "separator", "zoom", "appbar"
        };

        const int ElementNotEnabled = unchecked((int)0x80040200);
        const int ElementNotAvailable = unchecked((int)0x80040201);

        public static readonly IUIAutomation6 Client = Create();

        static IUIAutomation6 Create()
        {
            var client = (IUIAutomation6)new CUIAutomation8();
            client.AutoSetFocus = 0;
            return client;
        }

        public static string Role(int controlType)
        {
            var index = controlType - 50000;
            return index >= 0 && index < Roles.Length ? Roles[index] : "custom";
        }

        /// <summary>The pattern, or null when the element does not offer it.</summary>
        public static T Pattern<T>(IUIAutomationElement element, int id) where T : class
        {
            return element.GetCurrentPattern(id) as T;
        }

        public static IEnumerable<IUIAutomationElement> Each(IUIAutomationElementArray elements)
        {
            if (elements == null) yield break;
            for (var i = 0; i < elements.Length; i++) yield return elements.GetElement(i);
        }

        public static List<IUIAutomationElement> FindAll(IUIAutomationElement parent, TreeScope scope, int controlType)
        {
            return new List<IUIAutomationElement>(Each(parent.FindAll(scope, Client.CreatePropertyCondition(ControlType, controlType))));
        }

        public static Rectangle Rect(tagRECT r)
        {
            return Rectangle.FromLTRB(r.left, r.top, r.right, r.bottom);
        }

        public static bool IsGone(COMException error)
        {
            return error.ErrorCode == ElementNotAvailable;
        }

        public static bool IsDisabled(COMException error)
        {
            return error.ErrorCode == ElementNotEnabled;
        }
    }
}
