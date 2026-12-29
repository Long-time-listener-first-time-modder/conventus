// SPDX-License-Identifier: MIT
// Windows' brightness for ordinary white on an HDR screen ("SDR content brightness"), in nits: the launcher's HDR pictures
// (ui/screen-setup.js) are drawn as multiples of it. Asked from Windows once per opening, through PowerShell.
import { execFile } from 'node:child_process';

/** Windows' own answer is in thousandths of 80 nits; nonsense or no answer = 200, its usual default. */
export const whiteNits = text => { const v = Number(String(text).trim()); return v >= 1000 && v <= 10000 ? Math.round(v * 80 / 1000) : 200; };

const CS = 'using System;using System.Runtime.InteropServices;public static class W{' +
  '[DllImport("user32.dll")]static extern int GetDisplayConfigBufferSizes(uint f,out uint p,out uint m);' +
  '[DllImport("user32.dll")]static extern int QueryDisplayConfig(uint f,ref uint p,byte[] pa,ref uint m,byte[] mo,IntPtr t);' +
  '[DllImport("user32.dll")]static extern int DisplayConfigGetDeviceInfo(byte[] b);' +
  'static byte[] Ask(int type,int size,byte[] path,int at){var b=new byte[size];BitConverter.GetBytes(type).CopyTo(b,0);BitConverter.GetBytes(size).CopyTo(b,4);Array.Copy(path,at,b,8,12);return DisplayConfigGetDeviceInfo(b)==0?b:null;}' +
  // DISPLAYCONFIG_PATH_INFO is 72 bytes: the source's adapter and id at 0, the target's at 20
  'public static int Go(string dev){uint p,m;if(GetDisplayConfigBufferSizes(2,out p,out m)!=0)return 0;var pa=new byte[72*p];var mo=new byte[64*m];if(QueryDisplayConfig(2,ref p,pa,ref m,mo,IntPtr.Zero)!=0)return 0;' +
  'for(int i=0;i<p;i++){var n=Ask(1,84,pa,72*i);if(n==null||System.Text.Encoding.Unicode.GetString(n,20,64).Split((char)0)[0]!=dev)continue;var w=Ask(11,24,pa,72*i+20);return w==null?0:BitConverter.ToInt32(w,20);}return 0;}}';

export function sdrWhite(device) {
  if (!/^\\\\\.\\DISPLAY\d+$/.test(device)) return Promise.resolve(200);
  return new Promise(res => execFile('powershell', ['-NoProfile', '-Command', `Add-Type -TypeDefinition '${CS}'; [W]::Go('${device}')`],
    { windowsHide: true, timeout: 8000 }, (e, out) => res(whiteNits(e ? '' : out))));
}
