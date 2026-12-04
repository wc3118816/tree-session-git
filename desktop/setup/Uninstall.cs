using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("年轮 SessionGit 卸载程序")]
[assembly: AssemblyDescription("卸载年轮 SessionGit")]
[assembly: AssemblyCompany("wc3118816")]
[assembly: AssemblyProduct("年轮 SessionGit")]
[assembly: AssemblyCopyright("Copyright © 2026 chuwang1995")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

namespace SessionGitUninstall
{
    internal static class Program
    {
        private const string AppName = "年轮 SessionGit";
        private const string ShortcutName = "年轮 SessionGit.lnk";
        private const string UninstallShortcutName = "卸载 年轮 SessionGit.lnk";
        private const string StartMenuFolderName = "年轮 SessionGit";
        private const string UninstallKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\SessionGit";

        [STAThread]
        private static void Main(string[] args)
        {
            bool silent = false;
            if (args != null)
            {
                for (int index = 0; index < args.Length; index += 1)
                {
                    if (string.Equals(args[index], "/S", StringComparison.OrdinalIgnoreCase)
                        || string.Equals(args[index], "/SILENT", StringComparison.OrdinalIgnoreCase))
                    {
                        silent = true;
                    }
                }
            }

            string installDir = Path.GetDirectoryName(Application.ExecutablePath);
            if (string.IsNullOrEmpty(installDir) || !Directory.Exists(installDir))
            {
                if (!silent) MessageBox.Show("找不到安装目录。", AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                Environment.Exit(1);
            }

            if (IsSessionGitRunning())
            {
                if (!silent)
                {
                    MessageBox.Show(
                        "请先关闭年轮 SessionGit，再运行卸载程序。",
                        AppName,
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning);
                }
                Environment.Exit(1);
            }

            if (!silent)
            {
                DialogResult answer = MessageBox.Show(
                    "确定卸载年轮 SessionGit 吗？\r\n\r\n安装目录、隐藏的 SessionGitData（设置、演示仓库副本、日志）都会被删除。",
                    AppName,
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question,
                    MessageBoxDefaultButton.Button2);
                if (answer != DialogResult.Yes) return;
            }

            bool failed = false;
            try { RemoveShortcuts(); }
            catch (Exception error)
            {
                failed = true;
                if (!silent) MessageBox.Show("删除快捷方式失败：\r\n" + error.Message, AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            try { RemoveUninstallEntry(); }
            catch (Exception error)
            {
                failed = true;
                if (!silent) MessageBox.Show("删除卸载注册信息失败：\r\n" + error.Message, AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }

            try
            {
                // The uninstaller itself lives in the target directory, so let a
                // detached cmd wait until this process exits before removing it.
                string command = "/c ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"" + installDir + "\"";
                ProcessStartInfo info = new ProcessStartInfo();
                info.FileName = Path.Combine(Environment.SystemDirectory, "cmd.exe");
                info.Arguments = command;
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(info);
            }
            catch (Exception error)
            {
                failed = true;
                if (!silent) MessageBox.Show("启动目录清理失败：\r\n" + error.Message + "\r\n\r\n请手动删除：\r\n" + installDir, AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }

            if (!silent && !failed)
            {
                MessageBox.Show("卸载完成。", AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
            Environment.Exit(failed ? 1 : 0);
        }

        private static bool IsSessionGitRunning()
        {
            try
            {
                Process[] processes = Process.GetProcessesByName("SessionGit");
                return processes != null && processes.Length > 0;
            }
            catch
            {
                return false;
            }
        }

        private static void RemoveShortcuts()
        {
            string desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), ShortcutName);
            if (File.Exists(desktop)) File.Delete(desktop);

            string programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
            string group = Path.Combine(programs, StartMenuFolderName);
            if (Directory.Exists(group)) Directory.Delete(group, true);
            // Remove shortcuts from older layouts as well.
            TryDelete(Path.Combine(programs, ShortcutName));
            TryDelete(Path.Combine(programs, UninstallShortcutName));
        }

        private static void RemoveUninstallEntry()
        {
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKeyPath, false);
        }

        private static void TryDelete(string file)
        {
            try { if (File.Exists(file)) File.Delete(file); }
            catch { }
        }
    }
}
