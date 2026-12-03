using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("年轮 SessionGit Desktop")]
[assembly: AssemblyDescription("年轮 SessionGit 原生桌面版启动器")]
[assembly: AssemblyCompany("wc3118816")]
[assembly: AssemblyProduct("年轮 SessionGit")]
[assembly: AssemblyCopyright("Copyright © 2026 chuwang1995")]
[assembly: AssemblyVersion("0.1.0.0")]
[assembly: AssemblyFileVersion("0.1.0.0")]

namespace SessionGitDesktopLauncher
{
    internal static class Program
    {
        private const string AppVersion = "0.1.0";
        private const string PayloadResource = "payload.zip";
        private const string MarkerFile = ".ready";
        private const string MutexName = "Local\\SessionGitDesktopLauncher";

        [STAThread]
        private static void Main(string[] args)
        {
            AppDomain.CurrentDomain.UnhandledException += delegate(object sender, UnhandledExceptionEventArgs eventArgs)
            {
                ReportException(eventArgs.ExceptionObject as Exception);
            };
            Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs eventArgs)
            {
                ReportException(eventArgs.Exception);
            };

            try
            {
                Run(args);
            }
            catch (Exception ex)
            {
                ReportException(ex);
            }
        }

        private static void Run(string[] args)
        {
            // Never inherit Node mode from a parent shell (for example an
            // Electron-based terminal). The inner app must run as Electron.
            Environment.SetEnvironmentVariable("ELECTRON_RUN_AS_NODE", null);

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string home = ResolveHome();
            try
            {
                FileAttributes attributes = File.GetAttributes(home);
                File.SetAttributes(home, attributes | FileAttributes.Hidden);
            }
            catch
            {
                // hiding is cosmetic; the app still works if it fails
            }

            string appDir = Path.Combine(home, "app-" + AppVersion);

            if (!IsReady(appDir))
            {
                Exception failure = null;
                using (SplashForm splash = new SplashForm())
                {
                    splash.Shown += delegate
                    {
                        ThreadPool.QueueUserWorkItem(delegate
                        {
                            Exception error = null;
                            try
                            {
                                using (Mutex mutex = new Mutex(false, MutexName))
                                {
                                    bool acquired = false;
                                    try
                                    {
                                        acquired = mutex.WaitOne(TimeSpan.FromMinutes(5));
                                        if (!acquired) throw new InvalidOperationException("等待其他 SessionGit 进程释放资源超时");
                                        if (!IsReady(appDir)) Extract(appDir, home);
                                    }
                                    finally
                                    {
                                        if (acquired) mutex.ReleaseMutex();
                                    }
                                }
                            }
                            catch (Exception ex)
                            {
                                error = ex;
                            }

                            failure = error;
                            try { splash.BeginInvoke(new Action(splash.Close)); }
                            catch { }
                        });
                    };
                    Application.Run(splash);
                }

                if (failure != null)
                {
                    MessageBox.Show(
                        "无法准备桌面运行时：\r\n\r\n" + failure.Message,
                        "年轮 SessionGit",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                    return;
                }
            }

            try
            {
                Launch(appDir, args, home);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "无法启动 SessionGit：\r\n\r\n" + ex.Message,
                    "年轮 SessionGit",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
        }

        private static void ReportException(Exception ex)
        {
            string text = DateTime.Now.ToString("s") + "\r\n" + (ex == null ? "unknown launcher error" : ex.ToString()) + "\r\n\r\n";
            string written = null;
            try
            {
                string[] candidates = new string[]
                {
                    Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location) ?? Path.GetTempPath(), "SessionGitData", "launcher-error.log"),
                    Path.Combine(Path.GetTempPath(), "SessionGitDesktop-launcher-error.log"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SessionGitDesktop", "launcher-error.log"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "SessionGit", "launcher-error.log")
                };
                for (int index = 0; index < candidates.Length; index += 1)
                {
                    try
                    {
                        string parent = Path.GetDirectoryName(candidates[index]);
                        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                        File.AppendAllText(candidates[index], text);
                        written = candidates[index];
                        break;
                    }
                    catch
                    {
                        // try the next location
                    }
                }
            }
            catch
            {
                // diagnostics are best effort
            }

            try
            {
                MessageBox.Show(
                    "SessionGit 启动器遇到错误：\r\n\r\n" + (ex == null ? "unknown" : ex.Message)
                        + (string.IsNullOrEmpty(written) ? string.Empty : "\r\n\r\n详细信息已写入：\r\n" + written),
                    "年轮 SessionGit",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
            catch
            {
                // nothing else we can do
            }
        }

        private static string ResolveHome()
        {
            string overridePath = Environment.GetEnvironmentVariable("SESSION_GIT_DESKTOP_HOME");
            if (!string.IsNullOrEmpty(overridePath))
            {
                try
                {
                    Directory.CreateDirectory(overridePath);
                    return Path.GetFullPath(overridePath);
                }
                catch
                {
                    // fall through to the writable locations
                }
            }

            // Prefer a portable data directory next to the exe. This works in
            // restricted environments where %LOCALAPPDATA% or %TEMP% is not
            // writable, and makes the single-file build truly portable.
            string exeDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            if (!string.IsNullOrEmpty(exeDir))
            {
                string portable = Path.Combine(exeDir, "SessionGitData");
                if (IsWritableDirectory(portable)) return portable;
            }

            string local = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SessionGitDesktop");
            if (IsWritableDirectory(local)) return local;

            string temp = Path.Combine(Path.GetTempPath(), "SessionGitDesktop");
            if (IsWritableDirectory(temp)) return temp;

            throw new InvalidOperationException("找不到可写的数据目录。请把 SessionGit 移到有写权限的文件夹，或检查磁盘空间/权限。");
        }

        private static bool IsWritableDirectory(string directory)
        {
            try
            {
                Directory.CreateDirectory(directory);
                string probe = Path.Combine(directory, ".write-test-" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return true;
            }
            catch
            {
                return false;
            }
        }

        private static bool IsReady(string appDir)
        {
            return File.Exists(Path.Combine(appDir, MarkerFile))
                && File.Exists(Path.Combine(appDir, "SessionGit.exe"));
        }

        private static void Extract(string appDir, string home)
        {
            Directory.CreateDirectory(home);
            string temp = appDir + ".tmp-" + Guid.NewGuid().ToString("N");
            string root = Path.GetFullPath(temp) + Path.DirectorySeparatorChar;

            try
            {
                if (Directory.Exists(temp)) Directory.Delete(temp, true);
                Directory.CreateDirectory(temp);

                using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadResource))
                {
                    if (stream == null) throw new InvalidOperationException("内置桌面资源缺失（payload.zip）");
                    using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                    {
                        foreach (ZipArchiveEntry entry in archive.Entries)
                        {
                            string target = Path.GetFullPath(Path.Combine(temp, entry.FullName));
                            if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                            {
                                throw new InvalidDataException("内置资源包含非法路径：" + entry.FullName);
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

                File.WriteAllText(Path.Combine(temp, MarkerFile), AppVersion);
                if (Directory.Exists(appDir)) Directory.Delete(appDir, true);
                Directory.Move(temp, appDir);
            }
            catch
            {
                try { if (Directory.Exists(temp)) Directory.Delete(temp, true); }
                catch { }
                throw;
            }
        }

        private static void Launch(string appDir, string[] args, string home)
        {
            string exe = Path.Combine(appDir, "SessionGit.exe");
            if (!File.Exists(exe)) throw new FileNotFoundException("找不到 SessionGit.exe", exe);

            string[] effectiveArgs = EnsureUserDataArgument(args, home);
            Process attempt = StartProcess(exe, appDir, effectiveArgs);
            if (attempt == null || HasArgument(effectiveArgs, "--no-sandbox")) return;

            // Some elevated/sandboxed Windows environments cannot initialize the
            // Chromium sandbox. Keep the secure default when it works, but fall
            // back to --no-sandbox when Electron exits immediately instead of
            // leaving the user with no window at all.
            if (attempt.WaitForExit(2000))
            {
                StartProcess(exe, appDir, AppendArgument(effectiveArgs, "--no-sandbox"));
            }
        }

        private static string[] EnsureUserDataArgument(string[] args, string home)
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

            string userData = Path.Combine(home, "user-data");
            Directory.CreateDirectory(userData);
            return AppendArgument(args, "--user-data-dir=" + userData);
        }

        private static Process StartProcess(string exe, string appDir, string[] args)
        {
            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = exe;
            info.WorkingDirectory = appDir;
            info.UseShellExecute = true;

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

        private sealed class SplashForm : Form
        {
            private readonly Font titleFont = new Font("Microsoft YaHei UI", 20F, FontStyle.Bold, GraphicsUnit.Point);
            private readonly Font bodyFont = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular, GraphicsUnit.Point);
            private readonly Font smallFont = new Font("Microsoft YaHei UI", 8F, FontStyle.Regular, GraphicsUnit.Point);

            public SplashForm()
            {
                Text = "年轮 SessionGit";
                FormBorderStyle = FormBorderStyle.None;
                StartPosition = FormStartPosition.CenterScreen;
                ClientSize = new Size(480, 300);
                BackColor = Color.FromArgb(5, 8, 15);
                ShowInTaskbar = true;
                TopMost = true;
                DoubleBuffered = true;

                Label title = new Label();
                title.Text = "年轮 SessionGit";
                title.Font = titleFont;
                title.ForeColor = Color.FromArgb(235, 244, 255);
                title.AutoSize = true;
                title.Location = new Point(140, 54);
                Controls.Add(title);

                Label subtitle = new Label();
                subtitle.Text = "正在准备原生桌面窗口…";
                subtitle.Font = bodyFont;
                subtitle.ForeColor = Color.FromArgb(145, 165, 188);
                subtitle.AutoSize = true;
                subtitle.Location = new Point(143, 102);
                Controls.Add(subtitle);

                ProgressBar progress = new ProgressBar();
                progress.Style = ProgressBarStyle.Marquee;
                progress.MarqueeAnimationSpeed = 28;
                progress.Location = new Point(40, 210);
                progress.Size = new Size(400, 6);
                Controls.Add(progress);

                Label footer = new Label();
                footer.Text = "首次启动会将桌面运行时解包到本机，之后启动会更快。";
                footer.Font = smallFont;
                footer.ForeColor = Color.FromArgb(100, 120, 144);
                footer.AutoSize = true;
                footer.Location = new Point(40, 234);
                Controls.Add(footer);
            }

            protected override void OnPaint(PaintEventArgs e)
            {
                base.OnPaint(e);
                e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
                using (Pen border = new Pen(Color.FromArgb(52, 78, 106), 1))
                {
                    e.Graphics.DrawRectangle(border, 0, 0, Width - 1, Height - 1);
                }

                Rectangle[] rings = new Rectangle[]
                {
                    new Rectangle(50, 50, 62, 62),
                    new Rectangle(62, 62, 38, 38),
                    new Rectangle(74, 74, 14, 14)
                };
                int[] alphas = new int[] { 190, 130, 255 };
                for (int index = 0; index < rings.Length; index += 1)
                {
                    using (Pen pen = new Pen(Color.FromArgb(alphas[index], 67, 230, 198), 1.4f))
                    {
                        e.Graphics.DrawEllipse(pen, rings[index]);
                    }
                }
            }

            protected override void Dispose(bool disposing)
            {
                if (disposing)
                {
                    titleFont.Dispose();
                    bodyFont.Dispose();
                    smallFont.Dispose();
                }
                base.Dispose(disposing);
            }
        }
    }
}
