using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("年轮 SessionGit")]
[assembly: AssemblyDescription("年轮 SessionGit 原生桌面版")]
[assembly: AssemblyCompany("wc3118816")]
[assembly: AssemblyProduct("年轮 SessionGit")]
[assembly: AssemblyCopyright("Copyright © 2026 chuwang1995")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

namespace SessionGitInstalledLauncher
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Environment.SetEnvironmentVariable("ELECTRON_RUN_AS_NODE", null);

            string baseDir = Path.GetDirectoryName(Application.ExecutablePath);
            if (string.IsNullOrEmpty(baseDir)) baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string appExe = Path.Combine(baseDir, "app", "SessionGit.exe");
            if (!File.Exists(appExe))
            {
                MessageBox.Show(
                    "找不到 app\\SessionGit.exe。\r\n\r\n请重新运行安装程序。",
                    "年轮 SessionGit",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return;
            }

            string dataRoot = Path.Combine(baseDir, "SessionGitData");
            string userData = Path.Combine(dataRoot, "user-data");
            Directory.CreateDirectory(userData);
            try
            {
                FileAttributes attributes = File.GetAttributes(dataRoot);
                File.SetAttributes(dataRoot, attributes | FileAttributes.Hidden);
            }
            catch
            {
                // cosmetic only
            }

            string[] effectiveArgs = EnsureUserDataArgument(args, userData);
            Process attempt = StartProcess(appExe, baseDir, effectiveArgs);
            if (attempt == null || HasArgument(effectiveArgs, "--no-sandbox")) return;

            // Keep the secure default; only fall back when Chromium cannot
            // initialize its sandbox in the current Windows environment.
            if (attempt.WaitForExit(2000))
            {
                StartProcess(appExe, baseDir, AppendArgument(effectiveArgs, "--no-sandbox"));
            }
        }

        private static Process StartProcess(string exe, string workingDirectory, string[] args)
        {
            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = exe;
            info.WorkingDirectory = workingDirectory;
            // Direct CreateProcess avoids ShellExecute's "Open File - Security
            // Warning" for unsigned local executables.
            info.UseShellExecute = false;
            info.CreateNoWindow = true;

            if (args != null && args.Length > 0)
            {
                string[] quoted = new string[args.Length];
                for (int index = 0; index < args.Length; index += 1)
                {
                    quoted[index] = QuoteArgument(args[index]);
                }
                info.Arguments = string.Join(" ", quoted);
            }

            return Process.Start(info);
        }

        private static string[] EnsureUserDataArgument(string[] args, string userData)
        {
            if (args != null)
            {
                for (int index = 0; index < args.Length; index += 1)
                {
                    if (string.Equals(args[index], "--user-data-dir", StringComparison.OrdinalIgnoreCase)
                        || args[index].StartsWith("--user-data-dir=", StringComparison.OrdinalIgnoreCase))
                    {
                        return args;
                    }
                }
            }
            return AppendArgument(args, "--user-data-dir=" + userData);
        }

        private static bool HasArgument(string[] args, string value)
        {
            if (args == null) return false;
            for (int index = 0; index < args.Length; index += 1)
            {
                if (string.Equals(args[index], value, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static string[] AppendArgument(string[] args, string value)
        {
            if (args == null) return new string[] { value };
            string[] next = new string[args.Length + 1];
            Array.Copy(args, next, args.Length);
            next[args.Length] = value;
            return next;
        }

        private static string QuoteArgument(string value)
        {
            if (value == null) return "\"\"";
            if (value.Length == 0) return "\"\"";
            if (value.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return value;
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }
    }
}
