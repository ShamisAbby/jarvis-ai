/**
 * A native confirmation dialog on the computer itself. A web page cannot
 * click it, so high-risk actions stay safe even if the browser side were
 * compromised.
 */
import { execFile } from 'node:child_process'
import { platform } from 'node:os'

const asAppleString = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'

export function nativeConfirm(title, message, timeoutSec = 60) {
  return new Promise((resolve) => {
    const text = String(message).slice(0, 900)
    if (platform() === 'darwin') {
      const script = `display dialog ${asAppleString(text)} with title ${asAppleString(title)} buttons {"Deny", "Allow"} default button "Deny" cancel button "Deny" with icon caution giving up after ${timeoutSec}`
      execFile('osascript', ['-e', script], { timeout: (timeoutSec + 5) * 1000 }, (err, stdout) => {
        resolve(!err && /button returned:Allow/.test(stdout) && !/gave up:true/.test(stdout))
      })
    } else if (platform() === 'win32') {
      const ps = `Add-Type -AssemblyName PresentationFramework; $r=[System.Windows.MessageBox]::Show(${JSON.stringify(text)}, ${JSON.stringify(title)}, 'YesNo', 'Warning'); Write-Output $r`
      execFile('powershell', ['-NoProfile', '-Command', ps], { timeout: (timeoutSec + 5) * 1000 }, (err, stdout) => resolve(!err && /Yes/.test(stdout)))
    } else {
      execFile('zenity', ['--question', '--title', title, '--text', text, `--timeout=${timeoutSec}`], { timeout: (timeoutSec + 5) * 1000 }, (err) => resolve(!err))
    }
  })
}
