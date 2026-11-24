/* -----------------------------------------------------------------------
 * GGPO.net (http://ggpo.net)  -  Copyright 2009 GroundStorm Studios, LLC.
 *
 * Use of this software is governed by the MIT license that can be found
 * in the LICENSE file.
 */

#ifndef _GGPO_WINDOWS_H_
#define _GGPO_WINDOWS_H_

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <mmsystem.h>
#include "types.h"

/* sc6-netplay patch: assertions are reported to the host (sc6hook.log) instead of a MessageBox + exit(0),
 * which would kill the game. Defined by the program that links GGPO. */
extern "C" void sc6_ggpo_assert(const char *msg);

class Platform {
public:  // types
   typedef DWORD ProcessID;

public:  // functions
   static ProcessID GetProcessID() { return GetCurrentProcessId(); }
   static void AssertFailed(char *msg) { sc6_ggpo_assert(msg); }
   static uint32 GetCurrentTimeMS() { return timeGetTime(); }
   static int GetConfigInt(const char* name);
   static bool GetConfigBool(const char* name);
};

#endif
