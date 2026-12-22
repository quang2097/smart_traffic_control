#pragma once
#include <stdint.h>
#include <string.h>

// Demo mode follows Native's phases, including subsecond Tg/yellow/Tr. It never
// feeds the strict queue timer. Every permissive output has a short source lease.
struct MirrorController {
  uint8_t phases[4] = {0,0,0,0};
  uint8_t latched[4] = {0,0,0,0};
  char link[37] = "";
  uint32_t sequence = 0;
  uint64_t deadline = 0;
  void fault() { memset(phases,0,sizeof(phases)); deadline=0; }
  void tick(uint64_t now) { if (now >= deadline) fault(); }
  bool offer(const char* id, uint32_t seq, const uint8_t* values, uint32_t lease, uint64_t now) {
    if (!id || strlen(id)!=36 || !seq || !lease || lease>5000) { fault();return false; }
    int green=0,yellow=0;
    for(int i=0;i<4;++i) { if(values[i]>2) {fault();return false;} if(values[i]==2)++green; if(values[i]==1)++yellow; }
    // Native's startup stage can paint several groups yellow simultaneously.
    if(green>1 || (green && yellow)) {fault();return false;}
    if(strcmp(link,id)==0) {
      if(seq<sequence || (seq==sequence && memcmp(latched,values,4)!=0)) {fault();return false;}
    } else {strncpy(link,id,36);link[36]=0;sequence=0;}
    sequence=seq;memcpy(latched,values,4);memcpy(phases,values,4);deadline=now+lease;return true;
  }
};
