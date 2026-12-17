#include "StrictController.h"
#include "MirrorController.h"
#include <assert.h>
#include <iostream>

int main() {
  MirrorController m;
  const char* link="11111111-1111-1111-1111-111111111111";
  uint8_t green[4]={0,0,2,0},yellow[4]={0,0,1,0},red[4]={0,0,0,0},bad[4]={2,2,0,0};
  assert(m.offer(link,1,green,500,0)); m.tick(499);assert(m.phases[2]==2);
  m.tick(500);assert(!m.phases[2]);
  assert(m.offer(link,2,yellow,100,501));m.tick(600);assert(m.phases[2]==1);
  assert(!m.offer(link,1,green,100,601));assert(!m.phases[2]);
  assert(!m.offer(link,3,bad,100,602));
  assert(m.offer(link,4,red,100,603));assert(!m.offer(link,4,green,100,604));
  assert(m.offer(link,5,green,100,605));m.fault();assert(!m.phases[2]);
  assert(!m.offer(link,6,green,5001,606));
  uint8_t startup[4]={1,1,1,1};assert(m.offer(link,7,startup,100,607));
  m.tick(707);for(auto phase:m.phases)assert(phase==0);
  StrictController c; c.begin(0);
  assert(c.offer({1,true,10}, 0));
  c.tick(1999); assert(c.phase == Phase::Waiting);
  c.tick(2000); assert(c.phase == Phase::Green && c.deadline == 12000);
  assert(c.offer({2,false,20}, 3000));
  assert(!c.offer({1,true,180}, 4000)); assert(c.deadline == 12000);
  assert(!c.offer({2,false,180}, 5000)); assert(c.pending.redSeconds == 20);
  c.tick(11999); assert(c.phase == Phase::Green);
  c.tick(12000); assert(c.phase == Phase::Yellow && c.deadline == 15000);
  assert(c.offer({2,false,20}, 14000));
  c.tick(15000); assert(c.phase == Phase::Clearance && c.deadline == 17000);
  c.tick(17000); assert(c.phase == Phase::Waiting && c.completedId == 1);
  c.tick(17001); assert(c.phase == Phase::Green && c.active.id == 2 && c.deadline == 37001);
  c.networkFault(); assert(c.deadline == 37001);
  c.tick(37001); assert(c.phase == Phase::Yellow);
  c.tick(40001); c.tick(42001); c.tick(50000); assert(c.phase == Phase::Waiting);
  assert(!c.offer({1,true,10},50000)); // Replayed completed command cannot run.
  assert(!c.offer({3,false,10},50000)); // No same-direction extension.
  assert(c.offer({3,true,30},50000)); c.tick(56000); assert(c.phase == Phase::Waiting); // Stale queued command.
  assert(c.offer({3,true,30},56000)); c.tick(56001); assert(c.active.id == 3);
  c.tick(999999); assert(c.phase == Phase::Yellow && c.deadline == 1002999); // Late tick cannot skip clearance.
  StrictController rollover; rollover.begin(4294967290ULL); rollover.offer({1,true,10},4294967290ULL);
  rollover.tick(4294969290ULL); assert(rollover.remaining(4294969291ULL)==9999);
  // Revocation, null next-command responses and rejected responses discard only
  // buffered work. Every latched hold/yellow/clearance deadline remains intact.
  StrictController revoked; revoked.begin(0); assert(revoked.offer({1,true,10},0)); revoked.tick(2000);
  for(auto time : {3000ULL,12000ULL,15000ULL}) {
    revoked.tick(time); assert(revoked.offer({2,false,20},time));
    auto phase=revoked.phase;auto deadline=revoked.deadline;
    revoked.networkFault();assert(!revoked.pending.id);assert(revoked.phase==phase && revoked.deadline==deadline);
  }
  revoked.tick(17000);revoked.tick(18000);assert(revoked.phase==Phase::Waiting && revoked.completedId==1);
  std::cout << "PASS Native mirror lease/phase/replay validation and strict timing, pending immutability, duplicate/replay protection, clearance, offline behavior and long uptime\n";
}
