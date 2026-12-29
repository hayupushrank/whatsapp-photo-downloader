using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace WADriveBatcherSetup
{
    internal sealed class SetupForm : Form
    {
        private const string AppName = "WA Drive Batcher";
        private const string AppKey = "WADriveBatcher";
        private const string PayloadResourceName = "WADriveBatcher.payload.zip";

        private readonly string _appVersion;
        private readonly TextBox _pathBox;
        private readonly Button _browseBtn;
        private readonly CheckBox _desktopChk;
        private readonly CheckBox _startMenuChk;
        private readonly CheckBox _launchChk;
        private readonly ProgressBar _progressBar;
        private readonly Label _statusLabel;
        private readonly Button _installBtn;
        private readonly Button _cancelBtn;

        private readonly bool _silentMode;
        private volatile bool _isInstalling;
        private volatile bool _installSucceeded;

        public SetupForm(bool silentMode = false)
        {
            _silentMode = silentMode;
            var asmVer = Assembly.GetExecutingAssembly().GetName().Version;
            _appVersion = asmVer != null ? string.Format("{0}.{1}.{2}", asmVer.Major, asmVer.Minor, asmVer.Build) : "0.1.0";

            Text = AppName + " Setup";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(520, 360);
            BackColor = Color.White;
            Font = new Font("Segoe UI", 9.2f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            // Header banner
            var header = new Panel
            {
                Dock = DockStyle.Top,
                Height = 76,
                BackColor = Color.FromArgb(13, 17, 23),
            };
            var accent = new Panel
            {
                Dock = DockStyle.Bottom,
                Height = 4,
                BackColor = Color.FromArgb(16, 185, 129),
            };
            header.Controls.Add(accent);

            var title = new Label
            {
                Text = AppName,
                Font = new Font("Segoe UI", 15f, FontStyle.Bold),
                ForeColor = Color.White,
                Location = new Point(22, 14),
                AutoSize = true,
            };
            var subtitle = new Label
            {
                Text = "Version " + _appVersion + "  •  No Node.js or Administrator rights required",
                Font = new Font("Segoe UI", 8.8f),
                ForeColor = Color.FromArgb(156, 163, 175),
                Location = new Point(23, 44),
                AutoSize = true,
            };
            header.Controls.Add(title);
            header.Controls.Add(subtitle);
            Controls.Add(header);

            // Install path section
            var pathLabel = new Label
            {
                Text = "Install Location:",
                Font = new Font("Segoe UI", 9.2f, FontStyle.Bold),
                Location = new Point(22, 94),
                AutoSize = true,
            };
            Controls.Add(pathLabel);

            string defaultDir = ReadExistingInstallLocation() ?? Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                AppName
            );

            _pathBox = new TextBox
            {
                Text = defaultDir,
                Location = new Point(22, 118),
                Size = new Size(388, 25),
            };
            Controls.Add(_pathBox);

            _browseBtn = new Button
            {
                Text = "Browse...",
                Location = new Point(418, 117),
                Size = new Size(80, 26),
            };
            _browseBtn.Click += (s, e) =>
            {
                using (var dlg = new FolderBrowserDialog { SelectedPath = _pathBox.Text })
                {
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        _pathBox.Text = dlg.SelectedPath;
                    }
                }
            };
            Controls.Add(_browseBtn);

            // Options
            _desktopChk = new CheckBox
            {
                Text = "Create Desktop shortcut icon",
                Checked = true,
                Location = new Point(22, 158),
                AutoSize = true,
            };
            _startMenuChk = new CheckBox
            {
                Text = "Create Start Menu shortcut",
                Checked = true,
                Location = new Point(22, 184),
                AutoSize = true,
            };
            _launchChk = new CheckBox
            {
                Text = "Launch WA Drive Batcher immediately after installation",
                Checked = true,
                Location = new Point(22, 210),
                AutoSize = true,
            };
            Controls.Add(_desktopChk);
            Controls.Add(_startMenuChk);
            Controls.Add(_launchChk);

            // Progress area
            _statusLabel = new Label
            {
                Text = "Click Install to copy files and create shortcuts.",
                ForeColor = Color.FromArgb(75, 85, 99),
                Location = new Point(22, 248),
                Size = new Size(476, 20),
            };
            Controls.Add(_statusLabel);

            _progressBar = new ProgressBar
            {
                Location = new Point(22, 272),
                Size = new Size(476, 20),
                Minimum = 0,
                Maximum = 100,
                Value = 0,
            };
            Controls.Add(_progressBar);

            // Footer buttons
            _installBtn = new Button
            {
                Text = "Install",
                Location = new Point(312, 310),
                Size = new Size(92, 32),
                BackColor = Color.FromArgb(16, 185, 129),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
            };
            _installBtn.FlatAppearance.BorderSize = 0;
            _installBtn.Click += OnInstallClicked;
            Controls.Add(_installBtn);

            _cancelBtn = new Button
            {
                Text = "Cancel",
                Location = new Point(412, 310),
                Size = new Size(86, 32),
            };
            _cancelBtn.Click += (s, e) => Close();
            Controls.Add(_cancelBtn);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (_isInstalling)
            {
                e.Cancel = true;
                return;
            }
            base.OnFormClosing(e);
        }

        private void OnInstallClicked(object sender, EventArgs e)
        {
            if (_installSucceeded)
            {
                if (_launchChk.Checked)
                {
                    string exePath = Path.Combine(_pathBox.Text.Trim(), AppName + ".exe");
                    if (File.Exists(exePath))
                    {
                        try { Process.Start(new ProcessStartInfo { FileName = exePath, WorkingDirectory = Path.GetDirectoryName(exePath), UseShellExecute = true }); }
                        catch { }
                    }
                }
                Close();
                return;
            }

            string targetDir = _pathBox.Text.Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show("Please choose a valid installation folder.", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _isInstalling = true;
            _pathBox.Enabled = false;
            _browseBtn.Enabled = false;
            _desktopChk.Enabled = false;
            _startMenuChk.Enabled = false;
            _installBtn.Enabled = false;
            _cancelBtn.Enabled = false;

            bool makeDesktop = _desktopChk.Checked;
            bool makeStartMenu = _startMenuChk.Checked;

            var t = new Thread(() => RunInstall(targetDir, makeDesktop, makeStartMenu)) { IsBackground = true };
            t.Start();
        }

        private void UpdateUi(string status, int percent)
        {
            if (IsDisposed) return;
            if (InvokeRequired)
            {
                try { BeginInvoke(new Action(() => UpdateUi(status, percent))); }
                catch { }
                return;
            }
            _statusLabel.Text = status;
            _progressBar.Value = Math.Min(100, Math.Max(0, percent));
        }

        private void RunInstall(string targetDir, bool makeDesktop, bool makeStartMenu)
        {
            try
            {
                UpdateUi("Stopping any running WA Drive Batcher instance...", 5);
                TryShutdownRunningApp();

                Directory.CreateDirectory(targetDir);

                using (Stream payloadStream = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadResourceName))
                {
                    if (payloadStream == null)
                    {
                        throw new InvalidOperationException("Installer payload is missing.");
                    }

                    using (var archive = new ZipArchive(payloadStream, ZipArchiveMode.Read))
                    {
                        int total = Math.Max(1, archive.Entries.Count);
                        int done = 0;

                        foreach (ZipArchiveEntry entry in archive.Entries)
                        {
                            string rel = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                            string destPath = Path.GetFullPath(Path.Combine(targetDir, rel));

                            // Path traversal guard
                            string rootFull = Path.GetFullPath(targetDir);
                            if (!destPath.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase))
                            {
                                continue;
                            }

                            if (string.IsNullOrEmpty(entry.Name))
                            {
                                Directory.CreateDirectory(destPath);
                            }
                            else
                            {
                                // Never overwrite user data directories during in-place or portable upgrades
                                string relLower = rel.ToLowerInvariant();
                                if (File.Exists(destPath) &&
                                    (relLower.StartsWith("data\\") ||
                                     relLower.StartsWith("output_batches\\") ||
                                     relLower.StartsWith("wa_profile") ||
                                     relLower.StartsWith("collages\\")))
                                {
                                    done++;
                                    continue;
                                }
                                Directory.CreateDirectory(Path.GetDirectoryName(destPath));
                                entry.ExtractToFile(destPath, true);
                            }

                            done++;
                            if (done % 12 == 0 || done == total)
                            {
                                int pct = 8 + (int)(82.0 * done / total);
                                UpdateUi(string.Format("Extracting files ({0}/{1})...", done, total), pct);
                            }
                        }
                    }
                }

                // Mark as installed mode so user data lives safely in %LocalAppData%\WA Drive Batcher across upgrades
                File.WriteAllText(Path.Combine(targetDir, "installed.marker"), "installed=" + DateTime.UtcNow.ToString("o"));

                string exePath = Path.Combine(targetDir, AppName + ".exe");
                string uninstallPath = Path.Combine(targetDir, "Uninstall.cmd");

                UpdateUi("Creating shortcuts and uninstaller...", 94);
                WriteUninstaller(uninstallPath, targetDir);

                if (makeDesktop)
                {
                    string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                    CreateShortcut(Path.Combine(desktop, AppName + ".lnk"), exePath, targetDir, "Launch WA Drive Batcher");
                }

                if (makeStartMenu)
                {
                    string startDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                        AppName
                    );
                    Directory.CreateDirectory(startDir);
                    CreateShortcut(Path.Combine(startDir, AppName + ".lnk"), exePath, targetDir, "Launch WA Drive Batcher");
                    CreateShortcut(Path.Combine(startDir, "Uninstall " + AppName + ".lnk"), uninstallPath, targetDir, "Uninstall WA Drive Batcher");
                }

                RegisterUninstallEntry(targetDir, exePath, uninstallPath);

                _isInstalling = false;
                _installSucceeded = true;

                BeginInvoke(new Action(() =>
                {
                    _progressBar.Value = 100;
                    _statusLabel.Text = "Installation complete! Click Finish to launch " + AppName + ".";
                    _statusLabel.ForeColor = Color.FromArgb(5, 150, 105);
                    _installBtn.Text = "Finish";
                    _installBtn.Enabled = true;
                    _cancelBtn.Text = "Close";
                    _cancelBtn.Enabled = true;
                    if (_silentMode)
                    {
                        try { Process.Start(new ProcessStartInfo { FileName = exePath, WorkingDirectory = targetDir, UseShellExecute = true }); }
                        catch { }
                        Close();
                    }
                }));
            }
            catch (Exception ex)
            {
                _isInstalling = false;
                BeginInvoke(new Action(() =>
                {
                    _statusLabel.Text = "Installation failed.";
                    _statusLabel.ForeColor = Color.Firebrick;
                    _installBtn.Enabled = true;
                    _cancelBtn.Enabled = true;
                    MessageBox.Show("Installation failed:\n\n" + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
                }));
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            if (_silentMode && !_isInstalling)
            {
                string targetDir = _pathBox.Text.Trim();
                if (!string.IsNullOrEmpty(targetDir))
                {
                    _isInstalling = true;
                    _pathBox.Enabled = false;
                    _browseBtn.Enabled = false;
                    _desktopChk.Enabled = false;
                    _startMenuChk.Enabled = false;
                    _installBtn.Enabled = false;
                    _cancelBtn.Enabled = false;
                    var t = new Thread(() => RunInstall(targetDir, false, false)) { IsBackground = true };
                    t.Start();
                }
            }
        }

        private static string ReadExistingInstallLocation()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + AppKey))
                {
                    var val = key != null ? key.GetValue("InstallLocation") as string : null;
                    if (!string.IsNullOrWhiteSpace(val) && Directory.Exists(val))
                    {
                        return val.Trim();
                    }
                }
            }
            catch { }
            return null;
        }

        private static void TryShutdownRunningApp()
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:3000/api/system/shutdown");
                req.Method = "POST";
                req.Timeout = 2000;
                req.ContentLength = 0;
                using (var resp = req.GetResponse()) { }
                Thread.Sleep(1500);
            }
            catch { }
        }

        private static void CreateShortcut(string lnkPath, string targetPath, string workingDir, string description)
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                dynamic shell = Activator.CreateInstance(shellType);
                dynamic shortcut = shell.CreateShortcut(lnkPath);
                shortcut.TargetPath = targetPath;
                shortcut.WorkingDirectory = workingDir;
                shortcut.Description = description;
                shortcut.IconLocation = targetPath + ",0";
                shortcut.Save();
            }
            catch { }
        }

        private static void WriteUninstaller(string uninstallPath, string installDir)
        {
            string script =
                "@echo off\r\n" +
                "title Uninstall " + AppName + "\r\n" +
                "echo Stopping " + AppName + "...\r\n" +
                "powershell -NoProfile -Command \"try { Invoke-RestMethod -Method Post -TimeoutSec 2 http://127.0.0.1:3000/api/system/shutdown | Out-Null } catch {}\" >nul 2>nul\r\n" +
                "timeout /t 2 /nobreak >nul\r\n" +
                "del /f /q \"%USERPROFILE%\\Desktop\\" + AppName + ".lnk\" >nul 2>nul\r\n" +
                "rmdir /s /q \"%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\" + AppName + "\" >nul 2>nul\r\n" +
                "reg delete \"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + AppKey + "\" /f >nul 2>nul\r\n" +
                "echo.\r\n" +
                "echo Removing application program files (your downloaded photos in %%LocalAppData%%\\" + AppName + " are kept safe)...\r\n" +
                "start \"\" /min cmd /c \"timeout /t 2 /nobreak >nul && rmdir /s /q \\\"" + installDir + "\\\"\"\r\n" +
                "echo " + AppName + " has been uninstalled.\r\n" +
                "timeout /t 2 >nul\r\n" +
                "exit /b 0\r\n";
            File.WriteAllText(uninstallPath, script);
        }

        private void RegisterUninstallEntry(string installDir, string exePath, string uninstallPath)
        {
            try
            {
                using (var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + AppKey))
                {
                    if (key == null) return;
                    key.SetValue("DisplayName", AppName);
                    key.SetValue("DisplayVersion", _appVersion);
                    key.SetValue("Publisher", "WA Drive Batcher");
                    key.SetValue("InstallLocation", installDir);
                    key.SetValue("DisplayIcon", exePath);
                    key.SetValue("UninstallString", "\"" + uninstallPath + "\"");
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }
            catch { }
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            bool silent = false;
            if (args != null)
            {
                foreach (var a in args)
                {
                    if (string.Equals(a, "/SILENT", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase))
                    {
                        silent = true;
                    }
                }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm(silent));
        }
    }
}
