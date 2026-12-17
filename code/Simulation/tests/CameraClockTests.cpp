#include "traffic/TrainingData.hpp"
#include <cmath>
#include <iostream>
#include <stdexcept>
using namespace traffic;

void require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}
bool near(double a, double b) { return std::abs(a-b) < 1e-7; }

int main() {
    try {
        TrafficLight first;
        first.id=1; first.a={100,0}; first.b={100,20}; first.outDirection={1,0};
        first.greenSeconds=1; first.yellowSeconds=1; first.redSeconds=1000; first.offsetSeconds=2;
        auto second=first; second.id=2; second.a.y+=200; second.b.y+=200;
        std::vector<TrafficLight> lights{first,second};
        auto regions=defaultSignalRegions(lights);
        Entity shortQueue; shortQueue.id=10; shortQueue.center={95,5}; shortQueue.length=4;
        shortQueue.width=2; shortQueue.heading=0; shortQueue.speed=0;
        auto moderate=shortQueue; moderate.id=20; moderate.center.x=75;
        auto longQueue=shortQueue; longQueue.id=30; longQueue.center.x=35;
        auto independent=shortQueue; independent.id=40; independent.center.y=205;
        QueueConfig config; config.horizon=80; config.shortLimit=10; config.moderateLimit=40;
        SignalWaitTracker tracker;
        auto check=[&](double now, const std::vector<Entity>& vehicles, int code, double age, double start) {
            tracker.update(lights,vehicles,regions,now,config);
            const auto& snapshot=tracker.snapshot(); const auto& camera=snapshot.lights.at(1);
            if(camera.category!=code)throw std::runtime_error("Camera classification at "+std::to_string(now)+"s: expected "+std::to_string(code)+", got "+std::to_string(camera.category));
            require(near(camera.queueAge,age),"Queue age must span every nonempty severity and stay zero when empty");
            require(near(camera.queueChanged,start),"Nonempty queue entry time drifted");
            const auto& other=snapshot.lights.at(2);
            require(near(other.queueAge,now),"Independent camera clock was reset by another camera");
            const auto input=cameraClassificationFeatures(snapshot,regions,true,true);
            require(near(input[regions.size()],age),"Policy input differs from the measured camera clock");
        };
        check(0,{independent},0,0,0);
        check(2,{shortQueue,independent},1,0,2);
        check(5,{shortQueue,moderate,independent},2,3,2);
        check(8,{shortQueue,moderate,longQueue,independent},3,6,2);
        check(9,{shortQueue,independent},1,7,2);
        // A signal phase change does not clear a nonempty camera queue.
        const int oldPhase=tracker.snapshot().lights.at(1).phase;
        lights[0].greenSeconds=1000; lights[0].redSeconds=1; lights[0].offsetSeconds=0;
        check(10,{shortQueue,independent},1,8,2);
        require(tracker.snapshot().lights.at(1).phase!=oldPhase,"Phase-change regression did not exercise a changed phase");
        check(11,{independent},0,0,11);
        check(20,{independent},0,0,20);
        lights[0]=first; // Fresh stopped vehicles start a signal queue on red.
        check(21,{shortQueue,independent},1,0,21);
        check(24,{shortQueue,independent},1,3,21);
        require(tracker.takeQueueChanges().size()==6,"Class-change events must still record severity transitions");
        tracker.reset();tracker.update(lights,{},regions,0,config);
        require(near(tracker.snapshot().lights.at(1).queueAge,0),"Reset retained a previous queue clock");
        std::cout<<"PASS per-camera continuous nonempty clocks, severity/phase changes, empty reset and policy features\n";
        return 0;
    } catch(const std::exception& error) { std::cerr<<error.what()<<'\n';return 1; }
}
