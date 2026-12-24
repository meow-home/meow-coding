// Windows for scripts/smoke-desktop-helper.mjs. Never takes the focus.
//   SmokeTarget.exe form              a window with one control of each kind; prints what happens to them
//   SmokeTarget.exe cover x y w h     a topmost window that covers that area
// Input lines: "pointer" prints the position of the mouse, a number is a new width.
using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

class QuietForm : Form
{
    protected override bool ShowWithoutActivation { get { return true; } }
}

/// <summary>Stands for the window the user works in, so it must not become the foreground window itself.</summary>
class CoverForm : QuietForm
{
    protected override CreateParams CreateParams
    {
        get
        {
            var values = base.CreateParams;
            values.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
            return values;
        }
    }
}

static class SmokeTarget
{
    static void Say(string what)
    {
        Console.WriteLine(what);
    }

    [STAThread]
    static void Main(string[] args)
    {
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
        var form = args[0] == "cover" ? Cover(args) : Controls();
        // Ends with the script that started it.
        var watcher = new System.Threading.Thread(() =>
        {
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (line == "pointer") Say("pointer " + Cursor.Position);
                else form.Invoke(new Action(() => form.Width = int.Parse(line)));
            }
            Environment.Exit(0);
        });
        watcher.IsBackground = true;
        form.Shown += (s, e) => { watcher.Start(); Say("ready"); };
        Application.Run(form);
    }

    static Form Cover(string[] args)
    {
        return new CoverForm
        {
            Text = "Meow smoke test",
            FormBorderStyle = FormBorderStyle.None,
            StartPosition = FormStartPosition.Manual,
            Bounds = new Rectangle(int.Parse(args[1]), int.Parse(args[2]), int.Parse(args[3]), int.Parse(args[4])),
            BackColor = Color.DarkSlateGray,
            ShowInTaskbar = false,
            TopMost = true
        };
    }

    static Form Controls()
    {
        var form = new QuietForm
        {
            Text = "Meow smoke form",
            StartPosition = FormStartPosition.Manual,
            Bounds = new Rectangle(10, 10, 520, 420),
            BackColor = Color.White,
            ShowInTaskbar = false
        };

        var color = new Panel { Bounds = new Rectangle(380, 20, 100, 100), BackColor = Color.FromArgb(200, 30, 60) };
        var save = new Button { Text = "Save", Bounds = new Rectangle(20, 20, 100, 30) };
        var status = new Label { Text = "waiting", Bounds = new Rectangle(140, 26, 200, 20) };
        save.Click += (s, e) => { status.Text = "saved"; Say("clicked"); };
        var dead = new Button { Text = "Nothing", Bounds = new Rectangle(20, 260, 100, 30) };
        var ask = new Button { Text = "Ask", Bounds = new Rectangle(140, 260, 100, 30) };
        ask.Click += (s, e) => { using (var dialog = Question()) dialog.ShowDialog(form); };
        var off = new Button { Text = "Off", Bounds = new Rectangle(260, 260, 100, 30), Enabled = false };
        var agree = new CheckBox { Text = "Agree", Bounds = new Rectangle(20, 60, 100, 24) };
        agree.CheckedChanged += (s, e) => Say("agree " + agree.Checked);

        var comment = new TextBox { AccessibleName = "Comment", Bounds = new Rectangle(20, 100, 300, 24) };
        comment.TextChanged += (s, e) => Say("comment " + comment.Text);
        comment.KeyDown += (s, e) => Say("key " + e.KeyCode);
        var secret = new TextBox { AccessibleName = "Secret", UseSystemPasswordChar = true, Bounds = new Rectangle(20, 135, 300, 24) };
        secret.TextChanged += (s, e) => Say("secret changed");
        var locked = new TextBox { AccessibleName = "Locked", Text = "fixed", ReadOnly = true, Bounds = new Rectangle(20, 170, 300, 24) };

        var list = new ListBox { AccessibleName = "Rows", Bounds = new Rectangle(380, 140, 100, 100) };
        for (var i = 1; i <= 60; i++) list.Items.Add("Row " + i);
        list.SelectedIndexChanged += (s, e) => Say("row " + list.SelectedItem);

        var files = new ListView { AccessibleName = "Files", View = View.List, Bounds = new Rectangle(380, 250, 110, 60) };
        files.Items.Add("setup.exe");
        files.ItemSelectionChanged += (s, e) => { if (e.IsSelected) Say("file selected"); };
        files.ItemActivate += (s, e) => Say("file opened");

        var classic = new MainMenu();
        var file = classic.MenuItems.Add("&File");
        file.MenuItems.Add("&Reset", (s, e) => Say("menu reset"));
        file.MenuItems.Add(new MenuItem("Unavailable") { Enabled = false });
        file.MenuItems.Add("Export").MenuItems.Add("As text...\tCtrl+T", (s, e) => Say("menu export"));
        form.Menu = classic;

        form.Controls.AddRange(new Control[] { color, save, status, dead, ask, off, agree, comment, secret, locked, list, files });
        return form;
    }

    static Form Question()
    {
        var dialog = new QuietForm { Text = "Meow smoke question", Size = new Size(260, 140), ShowInTaskbar = false };
        var yes = new Button { Text = "Yes", Bounds = new Rectangle(20, 20, 80, 30), DialogResult = DialogResult.OK };
        yes.Click += (s, e) => Say("answered");
        dialog.Controls.Add(yes);
        return dialog;
    }
}
