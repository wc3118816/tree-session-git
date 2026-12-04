using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("年轮 SessionGit 安装程序")]
[assembly: AssemblyDescription("年轮 SessionGit 原生桌面版安装程序（不依赖系统 TEMP）")]
[assembly: AssemblyCompany("wc3118816")]
[assembly: AssemblyProduct("年轮 SessionGit")]
[assembly: AssemblyCopyright("Copyright © 2026 chuwang1995")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

namespace SessionGitSetup
{
    internal static class Program
    {
        internal const string AppName = "年轮 SessionGit";
        internal const string AppVersion = "0.1.0";
        internal const string AppExeName = "SessionGit.exe";
        internal const string UninstallExeName = "Uninstall.exe";

        private const string PayloadResource = "payload.zip";
        private const string LauncherResource = "launcher.exe";
        private const string UninstallerResource = "uninstall.exe";
        private const string UninstallKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\SessionGit";
        private const string ShortcutName = "年轮 SessionGit.lnk";
        private const string UninstallShortcutName = "卸载 年轮 SessionGit.lnk";
        private const string StartMenuFolderName = "年轮 SessionGit";

        [STAThread]
        private static void Main(string[] args)
        {
            InstallOptions options = ParseArgs(args);
            if (options.Silent)
            {
                try
                {
                    InstallCore(options, null);
                    Environment.Exit(0);
                }
                catch
                {
                    Environment.Exit(1);
                }
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm(options));
        }

        internal static string DefaultInstallDir()
        {
            if (Directory.Exists("D:\\"))
            {
                return Path.Combine("D:\\", "SessionGit");
            }
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                "SessionGit");
        }

        internal static InstallOptions ParseArgs(string[] args)
        {
            InstallOptions options = new InstallOptions();
            options.InstallDir = DefaultInstallDir();
            options.DesktopShortcut = true;
            options.StartMenuShortcut = true;
            options.LaunchAfterInstall = true;

            if (args == null) return options;
            for (int index = 0; index < args.Length; index += 1)
            {
                string arg = args[index];
                if (string.Equals(arg, "/S", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(arg, "/SILENT", StringComparison.OrdinalIgnoreCase))
                {
                    options.Silent = true;
                }
                else if (arg.StartsWith("/DIR=", StringComparison.OrdinalIgnoreCase))
                {
                    options.InstallDir = arg.Substring(5).Trim('"');
                }
                else if (string.Equals(arg, "/NOICONS", StringComparison.OrdinalIgnoreCase))
                {
                    options.DesktopShortcut = false;
                    options.StartMenuShortcut = false;
                }
                else if (string.Equals(arg, "/NOREG", StringComparison.OrdinalIgnoreCase))
                {
                    options.RegisterUninstall = false;
                }
                else if (string.Equals(arg, "/NORUN", StringComparison.OrdinalIgnoreCase))
                {
                    options.LaunchAfterInstall = false;
                }
                else if (string.Equals(arg, "/RUN", StringComparison.OrdinalIgnoreCase))
                {
                    options.LaunchAfterInstall = true;
                }
            }
            return options;
        }

        internal static void InstallCore(InstallOptions options, Action<string> report)
        {
            string target = Path.GetFullPath(options.InstallDir.Trim());
            string root = Path.GetPathRoot(target);
            if (string.IsNullOrEmpty(target) || string.Equals(target.TrimEnd('\\'), root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("请选择一个具体的安装文件夹，不能直接安装到磁盘根目录。");
            }

            Report(report, "正在创建安装目录…");
            Directory.CreateDirectory(target);

            string appPath = Path.Combine(target, AppExeName);
            string appDir = Path.Combine(target, "app");
            string innerApp = Path.Combine(appDir, AppExeName);
            string uninstallPath = Path.Combine(target, UninstallExeName);
            if (File.Exists(innerApp) && IsFileLocked(innerApp))
            {
                throw new IOException("目标目录里的 SessionGit 正在运行，请先关闭年轮 SessionGit 再安装。");
            }

            Report(report, "正在解包应用文件…");
            if (Directory.Exists(appDir)) Directory.Delete(appDir, true);
            Directory.CreateDirectory(appDir);
            ExtractZipResource(PayloadResource, appDir);

            Report(report, "正在写入启动器…");
            WriteResource(LauncherResource, appPath);
            Report(report, "正在写入卸载程序…");
            WriteResource(UninstallerResource, uninstallPath);

            if (options.DesktopShortcut || options.StartMenuShortcut)
            {
                Report(report, "正在创建快捷方式…");
                try
                {
                    if (options.StartMenuShortcut) CreateStartMenuShortcuts(appPath, uninstallPath);
                }
                catch (Exception error)
                {
                    // Shortcut failures must not roll back the actual installation.
                    options.Warnings.Add("开始菜单快捷方式创建失败：" + error.Message);
                }
                try
                {
                    if (options.DesktopShortcut) CreateShortcut(
                        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), ShortcutName),
                        appPath,
                        target,
                        "年轮 SessionGit · 对话驱动的项目时光机");
                }
                catch (Exception error)
                {
                    options.Warnings.Add("桌面快捷方式创建失败：" + error.Message);
                }
            }

            if (options.RegisterUninstall)
            {
                Report(report, "正在注册卸载信息…");
                try
                {
                    RegisterUninstall(target, appPath, uninstallPath);
                }
                catch (Exception error)
                {
                    options.Warnings.Add("卸载信息注册失败：" + error.Message);
                }
            }

            if (options.LaunchAfterInstall)
            {
                Report(report, "正在启动 SessionGit…");
                try
                {
                    ProcessStartInfo info = new ProcessStartInfo();
                    info.FileName = appPath;
                    info.WorkingDirectory = target;
                    info.UseShellExecute = false;
                    info.CreateNoWindow = true;
                    Process.Start(info);
                }
                catch (Exception error)
                {
                    options.Warnings.Add("安装完成，但启动失败：" + error.Message);
                }
            }
        }

        internal static void CreateStartMenuShortcuts(string appPath, string uninstallPath)
        {
            string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            string group = Path.Combine(programs, StartMenuFolderName);
            Directory.CreateDirectory(group);
            CreateShortcut(Path.Combine(group, ShortcutName), appPath, Path.GetDirectoryName(appPath), "年轮 SessionGit · 对话驱动的项目时光机");
            CreateShortcut(Path.Combine(group, UninstallShortcutName), uninstallPath, Path.GetDirectoryName(appPath), "卸载年轮 SessionGit");
        }

        internal static void CreateShortcut(string shortcutPath, string targetPath, string workingDirectory, string description)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) throw new InvalidOperationException("WScript.Shell 不可用");
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(shortcutPath);
            shortcut.TargetPath = targetPath;
            shortcut.WorkingDirectory = workingDirectory;
            shortcut.IconLocation = targetPath + ",0";
            shortcut.Description = description;
            shortcut.Save();
        }

        internal static void RegisterUninstall(string target, string appPath, string uninstallPath)
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(UninstallKeyPath))
            {
                if (key == null) throw new InvalidOperationException("无法创建卸载注册表项");
                key.SetValue("DisplayName", AppName);
                key.SetValue("DisplayVersion", AppVersion);
                key.SetValue("Publisher", "wc3118816");
                key.SetValue("InstallLocation", target);
                key.SetValue("DisplayIcon", appPath + ",0");
                key.SetValue("UninstallString", "\"" + uninstallPath + "\"");
                key.SetValue("QuietUninstallString", "\"" + uninstallPath + "\" /S");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                try
                {
                    FileInfo appInfo = new FileInfo(appPath);
                    key.SetValue("EstimatedSize", (int)(appInfo.Length / 1024), RegistryValueKind.DWord);
                }
                catch
                {
                    // optional
                }
            }
        }

        private static void ExtractZipResource(string name, string destination)
        {
            string root = Path.GetFullPath(destination) + Path.DirectorySeparatorChar;
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (stream == null) throw new InvalidOperationException("安装资源缺失：" + name);
                using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        string target = Path.GetFullPath(Path.Combine(destination, entry.FullName));
                        if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidDataException("安装资源包含非法路径：" + entry.FullName);
                        }
                        if (entry.FullName.EndsWith("/", StringComparison.Ordinal) || entry.Name.Length == 0)
                        {
                            Directory.CreateDirectory(target);
                            continue;
                        }
                        string parent = Path.GetDirectoryName(target);
                        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                        entry.ExtractToFile(target, true);
                    }
                }
            }
        }

        private static void WriteResource(string name, string destination)
        {
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (stream == null) throw new InvalidOperationException("安装资源缺失：" + name);
                using (FileStream file = new FileStream(destination, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    stream.CopyTo(file);
                }
            }
        }

        private static bool IsFileLocked(string filePath)
        {
            try
            {
                using (FileStream stream = new FileStream(filePath, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                {
                    return false;
                }
            }
            catch (IOException)
            {
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static void Report(Action<string> report, string message)
        {
            if (report != null) report(message);
        }
    }

    internal sealed class InstallOptions
    {
        internal string InstallDir = "";
        internal bool DesktopShortcut = true;
        internal bool StartMenuShortcut = true;
        internal bool RegisterUninstall = true;
        internal bool LaunchAfterInstall = true;
        internal bool Silent = false;
        internal readonly System.Collections.Generic.List<string> Warnings = new System.Collections.Generic.List<string>();
    }

    internal sealed class SetupForm : Form
    {
        private readonly InstallOptions options;
        private readonly TextBox pathBox;
        private readonly CheckBox desktopBox;
        private readonly CheckBox startMenuBox;
        private readonly CheckBox launchBox;
        private readonly Button installButton;
        private readonly Button cancelButton;
        private readonly Label statusLabel;
        private readonly ProgressBar progressBar;
        private bool installing;

        internal SetupForm(InstallOptions options)
        {
            this.options = options;
            Text = "年轮 SessionGit 安装程序";
            ClientSize = new Size(620, 390);
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(247, 249, 252);
            Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular, GraphicsUnit.Point);

            Label title = new Label();
            title.Text = "安装年轮 SessionGit";
            title.Font = new Font("Microsoft YaHei UI", 18F, FontStyle.Bold, GraphicsUnit.Point);
            title.ForeColor = Color.FromArgb(18, 32, 50);
            title.AutoSize = true;
            title.Location = new Point(28, 24);
            Controls.Add(title);

            Label subtitle = new Label();
            subtitle.Text = "安装程序会把程序直接写入目标目录，不依赖系统 TEMP。";
            subtitle.ForeColor = Color.FromArgb(82, 99, 120);
            subtitle.AutoSize = true;
            subtitle.Location = new Point(31, 66);
            Controls.Add(subtitle);

            Label pathLabel = new Label();
            pathLabel.Text = "安装目录";
            pathLabel.ForeColor = Color.FromArgb(55, 70, 88);
            pathLabel.AutoSize = true;
            pathLabel.Location = new Point(31, 112);
            Controls.Add(pathLabel);

            pathBox = new TextBox();
            pathBox.Text = options.InstallDir;
            pathBox.Location = new Point(34, 136);
            pathBox.Size = new Size(475, 28);
            Controls.Add(pathBox);

            Button browse = new Button();
            browse.Text = "浏览…";
            browse.Location = new Point(519, 134);
            browse.Size = new Size(70, 30);
            browse.Click += delegate { BrowseForFolder(); };
            Controls.Add(browse);

            desktopBox = new CheckBox();
            desktopBox.Text = "创建桌面快捷方式";
            desktopBox.Checked = options.DesktopShortcut;
            desktopBox.AutoSize = true;
            desktopBox.Location = new Point(34, 185);
            Controls.Add(desktopBox);

            startMenuBox = new CheckBox();
            startMenuBox.Text = "创建开始菜单快捷方式";
            startMenuBox.Checked = options.StartMenuShortcut;
            startMenuBox.AutoSize = true;
            startMenuBox.Location = new Point(220, 185);
            Controls.Add(startMenuBox);

            launchBox = new CheckBox();
            launchBox.Text = "安装后启动";
            launchBox.Checked = options.LaunchAfterInstall;
            launchBox.AutoSize = true;
            launchBox.Location = new Point(34, 214);
            Controls.Add(launchBox);

            statusLabel = new Label();
            statusLabel.Text = "准备安装";
            statusLabel.ForeColor = Color.FromArgb(82, 99, 120);
            statusLabel.AutoSize = true;
            statusLabel.Location = new Point(34, 257);
            Controls.Add(statusLabel);

            progressBar = new ProgressBar();
            progressBar.Style = ProgressBarStyle.Marquee;
            progressBar.MarqueeAnimationSpeed = 28;
            progressBar.Visible = false;
            progressBar.Location = new Point(34, 281);
            progressBar.Size = new Size(555, 7);
            Controls.Add(progressBar);

            installButton = new Button();
            installButton.Text = "安装";
            installButton.Location = new Point(419, 320);
            installButton.Size = new Size(80, 32);
            installButton.Click += delegate { StartInstall(); };
            Controls.Add(installButton);

            cancelButton = new Button();
            cancelButton.Text = "取消";
            cancelButton.Location = new Point(509, 320);
            cancelButton.Size = new Size(80, 32);
            cancelButton.Click += delegate { Close(); };
            Controls.Add(cancelButton);
        }

        private void BrowseForFolder()
        {
            using (FolderBrowserDialog dialog = new FolderBrowserDialog())
            {
                dialog.Description = "选择年轮 SessionGit 的安装目录";
                dialog.ShowNewFolderButton = true;
                try { dialog.SelectedPath = pathBox.Text; }
                catch { }
                if (dialog.ShowDialog(this) == DialogResult.OK)
                {
                    pathBox.Text = dialog.SelectedPath;
                }
            }
        }

        private void StartInstall()
        {
            if (installing) return;
            string target = pathBox.Text.Trim();
            if (target.Length == 0)
            {
                MessageBox.Show(this, "请选择安装目录。", Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            installing = true;
            installButton.Enabled = false;
            cancelButton.Enabled = false;
            pathBox.Enabled = false;
            desktopBox.Enabled = false;
            startMenuBox.Enabled = false;
            launchBox.Enabled = false;
            progressBar.Visible = true;

            options.InstallDir = target;
            options.DesktopShortcut = desktopBox.Checked;
            options.StartMenuShortcut = startMenuBox.Checked;
            options.LaunchAfterInstall = launchBox.Checked;
            options.RegisterUninstall = true;

            Thread thread = new Thread(delegate()
            {
                Exception failure = null;
                try
                {
                    Program.InstallCore(options, delegate(string message)
                    {
                        try { BeginInvoke(new Action(delegate { statusLabel.Text = message; })); }
                        catch { }
                    });
                }
                catch (Exception error)
                {
                    failure = error;
                }

                try
                {
                    BeginInvoke(new Action(delegate { FinishInstall(failure); }));
                }
                catch { }
            });
            thread.IsBackground = true;
            thread.Start();
        }

        private void FinishInstall(Exception failure)
        {
            progressBar.Visible = false;
            installing = false;
            if (failure != null)
            {
                installButton.Enabled = true;
                cancelButton.Enabled = true;
                pathBox.Enabled = true;
                desktopBox.Enabled = true;
                startMenuBox.Enabled = true;
                launchBox.Enabled = true;
                statusLabel.Text = "安装失败";
                MessageBox.Show(this, "安装失败：\r\n\r\n" + failure.Message, Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            string message = "安装完成。\r\n\r\n程序位置：" + options.InstallDir;
            if (options.Warnings.Count > 0)
            {
                message += "\r\n\r\n注意：\r\n" + string.Join("\r\n", options.Warnings.ToArray());
            }
            MessageBox.Show(this, message, Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
            Close();
        }
    }
}
