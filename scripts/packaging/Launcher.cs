using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace WADriveBatcher
{
    internal sealed class SplashForm : Form
    {
        private readonly Label _titleLabel;
        private readonly Label _statusLabel;
        private readonly Label _detailLabel;
        private readonly ProgressBar _progressBar;

        public SplashForm(Icon appIcon)
        {
            Text = "WA Drive Batcher";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            ControlBox = true;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(440, 170);
            BackColor = Color.FromArgb(13, 17, 23);
            ForeColor = Color.FromArgb(230, 237, 243);
            if (appIcon != null) Icon = appIcon;

            var accentBar = new Panel
            {
                Dock = DockStyle.Top,
                Height = 5,
                BackColor = Color.FromArgb(16, 185, 129),
            };
            Controls.Add(accentBar);

            _titleLabel = new Label
            {
                Text = "WA Drive Batcher",
                Font = new Font("Segoe UI", 14f, FontStyle.Bold),
                ForeColor = Color.FromArgb(240, 246, 252),
                Location = new Point(24, 22),
                AutoSize = true,
            };
            Controls.Add(_titleLabel);

            _statusLabel = new Label
            {
                Text = "Starting local server...",
                Font = new Font("Segoe UI", 9.5f, FontStyle.Regular),
                ForeColor = Color.FromArgb(139, 148, 158),
                Location = new Point(24, 54),
                Size = new Size(392, 22),
            };
            Controls.Add(_statusLabel);

            _progressBar = new ProgressBar
            {
                Location = new Point(24, 86),
                Size = new Size(392, 18),
                Style = ProgressBarStyle.Marquee,
                MarqueeAnimationSpeed = 28,
            };
            Controls.Add(_progressBar);

            _detailLabel = new Label
            {
                Text = "Zero-install desktop runtime",
                Font = new Font("Consolas", 8.2f, FontStyle.Regular),
                ForeColor = Color.FromArgb(110, 118, 129),
                Location = new Point(24, 116),
                Size = new Size(392, 34),
            };
            Controls.Add(_detailLabel);
        }

        public void SetProgress(string status, string detail, int? percent)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action(() => SetProgress(status, detail, percent))); }
                catch { }
                return;
            }
            if (!string.IsNullOrEmpty(status)) _statusLabel.Text = status;
            if (detail != null) _detailLabel.Text = detail;
            if (percent.HasValue && percent.Value >= 0 && percent.Value <= 100)
            {
                if (_progressBar.Style != ProgressBarStyle.Continuous)
                    _progressBar.Style = ProgressBarStyle.Continuous;
                _progressBar.Value = percent.Value;
            }
            else
            {
                if (_progressBar.Style != ProgressBarStyle.Marquee)
                    _progressBar.Style = ProgressBarStyle.Marquee;
            }
        }
    }

    internal sealed class TrayAppContext : ApplicationContext
    {
        private const string AppUrl = "http://127.0.0.1:3000";
        private const string HealthUrl = AppUrl + "/api/health";
        private const string ShutdownUrl = AppUrl + "/api/system/shutdown";

        private readonly string _appDir;
        private readonly string _dataRoot;
        private readonly string _browsersDir;
        private readonly string _nodeExePath;
        private readonly string _serverJsPath;
        private readonly Icon _appIcon;
        private readonly NotifyIcon _trayIcon;
        private readonly SplashForm _splash;
        private readonly StringBuilder _recentOutput = new StringBuilder();
        private readonly object _procLock = new object();

        private Process _serverProc;
        private volatile bool _isExiting;
        private volatile bool _isRestarting;

        public TrayAppContext()
        {
            _appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
            bool isInstalled = File.Exists(Path.Combine(_appDir, "installed.marker"));
            if (isInstalled)
            {
                string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                _dataRoot = Path.Combine(localAppData, "WA Drive Batcher");
            }
            else
            {
                _dataRoot = _appDir;
            }

            _browsersDir = Path.Combine(_dataRoot, "browsers");
            _nodeExePath = Path.Combine(_appDir, "runtime", "node.exe");
            _serverJsPath = Path.Combine(_appDir, "server.js");

            try { _appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
            catch { _appIcon = SystemIcons.Application; }

            var menu = new ContextMenuStrip();
            var openItem = new ToolStripMenuItem("Open WA Drive Batcher", null, (s, e) => OpenAppInBrowser());
            openItem.Font = new Font(openItem.Font, FontStyle.Bold);
            var folderItem = new ToolStripMenuItem("Open Output Folder", null, (s, e) => OpenOutputFolder());
            var dataItem = new ToolStripMenuItem("Open Data Folder", null, (s, e) => OpenFolderSafe(_dataRoot));
            var restartItem = new ToolStripMenuItem("Restart Server", null, (s, e) => RestartServerAsync());
            var exitItem = new ToolStripMenuItem("Stop && Exit", null, (s, e) => ShutdownAndExit());

            menu.Items.Add(openItem);
            menu.Items.Add(folderItem);
            menu.Items.Add(dataItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(restartItem);
            menu.Items.Add(exitItem);

            _trayIcon = new NotifyIcon
            {
                Icon = _appIcon,
                Text = "WA Drive Batcher (Starting...)",
                ContextMenuStrip = menu,
                Visible = true,
            };
            _trayIcon.DoubleClick += (s, e) => OpenAppInBrowser();

            _splash = new SplashForm(_appIcon);
            _splash.FormClosing += (s, e) =>
            {
                if (!_isExiting && _serverProc == null)
                {
                    ShutdownAndExit();
                }
            };
            _splash.Show();

            var bootThread = new Thread(BootstrapSequence) { IsBackground = true };
            bootThread.Start();
        }

        private bool HasBundledChromium()
        {
            try
            {
                if (!Directory.Exists(_browsersDir)) return false;
                foreach (string dir in Directory.GetDirectories(_browsersDir, "chromium-*"))
                {
                    if (File.Exists(Path.Combine(dir, "chrome-win", "chrome.exe")) ||
                        File.Exists(Path.Combine(dir, "chrome-win64", "chrome.exe")))
                    {
                        return true;
                    }
                }
            }
            catch { }
            return false;
        }

        private bool EnsureChromiumInstalled()
        {
            if (HasBundledChromium()) return true;

            Directory.CreateDirectory(_browsersDir);
            string cliJs = Path.Combine(_appDir, "node_modules", "playwright", "cli.js");
            if (!File.Exists(cliJs))
            {
                return true; // Let Playwright fall back to system Edge/Chrome
            }

            _splash.SetProgress(
                "First-time setup: Downloading Chromium browser engine...",
                "One-time download (~150 MB). Please keep internet connected.",
                null
            );

            var psi = new ProcessStartInfo
            {
                FileName = _nodeExePath,
                Arguments = "\"" + cliJs + "\" install chromium",
                WorkingDirectory = _appDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            psi.EnvironmentVariables["PLAYWRIGHT_BROWSERS_PATH"] = _browsersDir;

            var pctRegex = new Regex(@"(\d{1,3})%");
            string lastErrLine = "";

            try
            {
                using (var proc = Process.Start(psi))
                {
                    proc.OutputDataReceived += (s, e) =>
                    {
                        if (string.IsNullOrWhiteSpace(e.Data)) return;
                        string line = e.Data.Trim();
                        var m = pctRegex.Match(line);
                        int? pct = null;
                        if (m.Success)
                        {
                            int val;
                            if (int.TryParse(m.Groups[1].Value, out val)) pct = Math.Min(100, Math.Max(0, val));
                        }
                        _splash.SetProgress("First-time setup: Downloading browser engine...", line, pct);
                    };
                    proc.ErrorDataReceived += (s, e) =>
                    {
                        if (string.IsNullOrWhiteSpace(e.Data)) return;
                        lastErrLine = e.Data.Trim();
                        _splash.SetProgress("First-time setup: Downloading browser engine...", lastErrLine, null);
                    };

                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();
                    proc.WaitForExit();

                    if (proc.ExitCode == 0 && HasBundledChromium())
                    {
                        _splash.SetProgress("Browser engine ready!", "Starting WA Drive Batcher...", 100);
                        return true;
                    }
                }
            }
            catch (Exception ex)
            {
                lastErrLine = ex.Message;
            }

            // Graceful fallback: if offline, Windows Edge/Chrome can still be used automatically by WhatsAppExtractor!
            _splash.SetProgress(
                "Using system browser fallback...",
                string.IsNullOrEmpty(lastErrLine) ? "Chromium download skipped; falling back to Edge/Chrome." : lastErrLine,
                null
            );
            Thread.Sleep(900);
            return true;
        }

        private void BootstrapSequence()
        {
            if (!File.Exists(_nodeExePath) || !File.Exists(_serverJsPath))
            {
                ShowFatalError(
                    "Application files are incomplete.\n\nMissing:\n" +
                    (!File.Exists(_nodeExePath) ? _nodeExePath + "\n" : "") +
                    (!File.Exists(_serverJsPath) ? _serverJsPath : "")
                );
                return;
            }

            Directory.CreateDirectory(_dataRoot);

            // If a server is already healthy on port 3000, just open it and exit duplicate launcher
            if (IsServerHealthy(1200))
            {
                OpenAppInBrowser();
                SafeExitUi();
                return;
            }

            EnsureChromiumInstalled();
            if (_isExiting) return;

            StartNodeServer();
        }

        private void StartNodeServer()
        {
            _splash.SetProgress("Starting WA Drive Batcher server...", "Opening application in browser (Tab 1)...", null);

            lock (_recentOutput) { _recentOutput.Clear(); }

            var psi = new ProcessStartInfo
            {
                FileName = _nodeExePath,
                Arguments = "\"" + _serverJsPath + "\"",
                WorkingDirectory = _appDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            psi.EnvironmentVariables["WA_APP_ROOT"] = _appDir;
            psi.EnvironmentVariables["WA_DATA_ROOT"] = _dataRoot;
            psi.EnvironmentVariables["PLAYWRIGHT_BROWSERS_PATH"] = _browsersDir;
            psi.EnvironmentVariables["WA_OPEN_APP_IN_PLAYWRIGHT"] = "1";

            Process proc;
            try
            {
                proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
                proc.OutputDataReceived += (s, e) => RecordOutput(e.Data);
                proc.ErrorDataReceived += (s, e) => RecordOutput(e.Data);
                proc.Exited += OnServerExited;
                proc.Start();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
            }
            catch (Exception ex)
            {
                ShowFatalError("Failed to start WA Drive Batcher runtime:\n\n" + ex.Message);
                return;
            }

            lock (_procLock) { _serverProc = proc; }

            // Poll /api/health up to 30 seconds
            bool healthy = false;
            for (int i = 0; i < 60; i++)
            {
                if (_isExiting || proc.HasExited) break;
                if (IsServerHealthy(1000))
                {
                    healthy = true;
                    break;
                }
                Thread.Sleep(500);
            }

            if (_isExiting) return;

            if (!healthy)
            {
                string logTail;
                lock (_recentOutput) { logTail = _recentOutput.ToString().Trim(); }
                ShowFatalError(
                    "WA Drive Batcher did not finish starting.\n\n" +
                    (string.IsNullOrEmpty(logTail) ? "Check data\\txt.log for details." : logTail)
                );
                return;
            }

            // Server is up! Hide splash and update tray tooltip
            RunOnUi(() =>
            {
                if (!_splash.IsDisposed) _splash.Hide();
                _trayIcon.Text = "WA Drive Batcher (Running)";
                _trayIcon.ShowBalloonTip(
                    2500,
                    "WA Drive Batcher is running",
                    "Right-click this tray icon anytime to Open App or Stop & Exit.",
                    ToolTipIcon.Info
                );
            });
        }

        private void RecordOutput(string line)
        {
            if (string.IsNullOrWhiteSpace(line)) return;
            lock (_recentOutput)
            {
                if (_recentOutput.Length > 2000) _recentOutput.Remove(0, 1000);
                _recentOutput.AppendLine(line.Trim());
            }
        }

        private void OnServerExited(object sender, EventArgs e)
        {
            if (_isExiting || _isRestarting) return;
            // Server exited cleanly (e.g. user closed the Playwright browser window) -> exit tray app too!
            SafeExitUi();
        }

        private void RestartServerAsync()
        {
            if (_isRestarting || _isExiting) return;
            _isRestarting = true;
            var t = new Thread(() =>
            {
                try
                {
                    RunOnUi(() =>
                    {
                        _trayIcon.Text = "WA Drive Batcher (Restarting...)";
                        if (!_splash.IsDisposed)
                        {
                            _splash.SetProgress("Restarting WA Drive Batcher...", "Saving state and reopening browser...", null);
                            _splash.Show();
                        }
                    });
                    StopNodeServerSync();
                    Thread.Sleep(500);
                    _isRestarting = false;
                    StartNodeServer();
                }
                finally
                {
                    _isRestarting = false;
                }
            }) { IsBackground = true };
            t.Start();
        }

        private void StopNodeServerSync()
        {
            // 1. Graceful HTTP shutdown so Playwright Chromium & SQLite close cleanly
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(ShutdownUrl);
                req.Method = "POST";
                req.Timeout = 3000;
                req.ContentLength = 0;
                using (var resp = req.GetResponse()) { }
            }
            catch { }

            Process proc;
            lock (_procLock) { proc = _serverProc; _serverProc = null; }

            if (proc != null)
            {
                try
                {
                    if (!proc.HasExited)
                    {
                        if (!proc.WaitForExit(5000))
                        {
                            try { proc.Kill(); } catch { }
                        }
                    }
                }
                catch { }
                finally
                {
                    try { proc.Dispose(); } catch { }
                }
            }
        }

        private void ShutdownAndExit()
        {
            if (_isExiting) return;
            _isExiting = true;
            var t = new Thread(() =>
            {
                StopNodeServerSync();
                SafeExitUi();
            }) { IsBackground = true };
            t.Start();
        }

        private void OpenAppInBrowser()
        {
            try
            {
                Process.Start(new ProcessStartInfo { FileName = AppUrl, UseShellExecute = true });
            }
            catch { }
        }

        private void OpenOutputFolder()
        {
            string outDir = Path.Combine(_dataRoot, "output_batches");
            Directory.CreateDirectory(outDir);
            OpenFolderSafe(outDir);
        }

        private static void OpenFolderSafe(string folderPath)
        {
            try
            {
                Directory.CreateDirectory(folderPath);
                Process.Start(new ProcessStartInfo { FileName = "explorer.exe", Arguments = "\"" + folderPath + "\"", UseShellExecute = true });
            }
            catch { }
        }

        private static bool IsServerHealthy(int timeoutMs)
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(HealthUrl);
                req.Method = "GET";
                req.Timeout = timeoutMs;
                using (var resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private void ShowFatalError(string message)
        {
            _isExiting = true;
            RunOnUi(() =>
            {
                if (!_splash.IsDisposed) _splash.Hide();
                MessageBox.Show(message, "WA Drive Batcher", MessageBoxButtons.OK, MessageBoxIcon.Error);
                SafeExitUi();
            });
        }

        private void RunOnUi(Action action)
        {
            if (!_splash.IsDisposed && _splash.IsHandleCreated)
            {
                try { _splash.BeginInvoke(action); return; }
                catch { }
            }
            try { action(); } catch { }
        }

        private void SafeExitUi()
        {
            RunOnUi(() =>
            {
                try { _trayIcon.Visible = false; _trayIcon.Dispose(); } catch { }
                try { if (!_splash.IsDisposed) _splash.Close(); } catch { }
                ExitThread();
            });
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool createdNew;
            using (var mutex = new Mutex(true, "Global\\WADriveBatcher_SingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    try
                    {
                        Process.Start(new ProcessStartInfo { FileName = "http://127.0.0.1:3000", UseShellExecute = true });
                    }
                    catch { }
                    return;
                }

                Application.Run(new TrayAppContext());
            }
        }
    }
}
