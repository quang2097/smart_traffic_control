// Reuse the submodule's training environment verbatim, including physics,
// lane validation, wait observations, demand, and hold/yellow/Tr arbitration.
#define main original_training_runner_main
#include TRAINING_RUNNER
#undef main

void frame(Environment& env) {
    auto& sim=*env.sim;
    auto features=trainingFeatures(env.current);
    std::cout<<std::setprecision(17)<<"{\"time\":"<<sim.seconds()<<",\"done\":"<<(env.done?"true":"false")
      <<",\"active\":"<<sim.entities().size()<<",\"completed\":"<<sim.completed()
      <<",\"requested\":"<<env.requestedSpawns<<",\"inserted\":"<<env.insertedSpawns
      <<",\"width\":"<<sim.map().width<<",\"height\":"<<sim.map().height
      <<",\"scale\":"<<sim.map().metersPerPixel<<",\"observation\":[";
    for(int i=0;i<28;++i){if(i)std::cout<<',';std::cout<<features[i];}
    std::cout<<"],\"vehicles\":[";
    std::size_t count=0;
    for(auto& v:sim.entities()) {
        if(count==1000)break;
        if(count++)std::cout<<',';
        std::cout<<"["<<v.id<<','<<v.center.x<<','<<v.center.y<<','<<v.heading<<','<<v.length<<','<<v.width<<','<<static_cast<int>(v.kind)<<','<<v.speed<<"]";
    }
    std::cout<<"],\"signals\":[";count=0;
    for(auto& light:sim.trafficLights()) {
        if(count++)std::cout<<',';
        auto region=std::find_if(env.regions.begin(),env.regions.end(),[&](auto& r){return r.lightId==light.id;});
        auto phase=light.phase(sim.seconds());
        std::cout<<"["<<light.id<<','<<light.a.x<<','<<light.a.y<<','<<light.b.x<<','<<light.b.y<<','
          <<(phase==LightPhase::Green?2:phase==LightPhase::Yellow?1:0)<<','<<(region==env.regions.end()?-1:region->group)<<"]";
    }
    std::cout<<"],\"nodes\":[";count=0;
    for(auto& node:env.graph.nodes){if(count++)std::cout<<',';std::cout<<'['<<node.position.x<<','<<node.position.y<<','<<(node.spawn?1:0)<<','<<(node.destination?1:0)<<']';}
    std::cout<<"]}\n"<<std::flush;
}
int main(int argc,char** argv) {
    try {
        auto config=parse(argc,argv);Environment env(config);std::string line;
        while(std::getline(std::cin,line)) {
            try {
                std::istringstream command(line);std::string op;command>>op;
                if(op=="RESET") {
                    std::uint32_t seed=config.seed;int policy=0;command>>seed>>policy;env.config.holdControl=policy!=0;env.reset(seed);
                    if(!policy){env.hold.stop(env.lights);env.sim->setTrafficLights(env.lights);env.tracker.update(env.lights,env.sim->entities(),env.regions,0,env.config.queue);env.current=env.snapshot();}
                    frame(env);
                } else if(op=="STEP") {
                    int action=-1;double seconds=0;
                    if(!(command>>action>>seconds)||!std::isfinite(seconds)||seconds<=0||seconds>5)throw std::runtime_error("Invalid simulation step");
                    int submit=1;command>>submit;env.config.submitAction=submit!=0;
                    env.config.interval=seconds;bool forced=false;env.step(action,forced);frame(env);
                } else if(op=="QUIT") {env.finish("closed");break;}
                else throw std::runtime_error("Unknown simulation command");
            } catch(const std::exception& error) {std::cout<<"{\"error\":";jsonString(std::cout,error.what());std::cout<<"}\n"<<std::flush;}
        }
    }catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
}
