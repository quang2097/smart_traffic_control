// Reuse the submodule's training environment verbatim, including physics,
// lane validation, wait observations, demand, and hold/yellow/Tr arbitration.
#define main original_training_runner_main
#include TRAINING_RUNNER
#undef main

void writeRewardProfile(const Config& config) {
    const auto profile=config.rewardProfile;
    std::cout<<"{\"reward_version\":\""<<rewardProfileName(profile)<<'"';
    if(profile==RewardProfile::SumMaxWaitV3 || profile==RewardProfile::MeanMaxWaitV2) {
        std::cout<<",\"max_wait_scale_s\":"<<adaptiveWaitScaleSeconds;
        if(profile==RewardProfile::MeanMaxWaitV2)std::cout<<",\"mean_wait_scale_s\":"<<adaptiveWaitScaleSeconds;
    }
    if(profile==RewardProfile::MaxWaitV1)std::cout<<",\"max_wait_threshold_s\":"<<maxWaitThresholdSeconds<<",\"max_wait_penalty_weight\":"<<maxWaitPenaltyWeight;
    std::cout<<",\"switch_penalty\":"<<config.switchPenalty<<'}';
}

void frame(Environment& env,const std::string& schema) {
    auto& sim=*env.sim;
    auto features=trainingFeatures(env.current);
    auto policyFeatures=schema=="traffic_practical_v1"?practicalFeatures(env.current):schema.find("traffic_queue_cameras_")==0?cameraClassificationFeatures(env.current,env.regions,env.config.cameraTiming,env.config.greenHistory):schema.find("traffic_queue_class_")==0?classificationFeatures(env.current,env.config.greenHistory):features;
    // Preserve upstream controller diagnostics without confusing policy inputs
    // with the 14-per-group metrics consumed by the viewer.
    std::ostringstream native;auto* old=std::cout.rdbuf(native.rdbuf());
    try{env.response();}catch(...){std::cout.rdbuf(old);throw;}
    std::cout.rdbuf(old);auto json=native.str();auto end=json.find_last_of('}');
    auto key=json.find("\"observation\":");if(key!=std::string::npos)json.replace(key,13,"\"runnerInput\"");
    end=json.find_last_of('}');if(end==std::string::npos)throw std::runtime_error("Invalid native state");
    std::cout<<json.substr(0,end)<<std::setprecision(17)
      <<",\"active\":"<<sim.entities().size()<<",\"completed\":"<<sim.completed()
      <<",\"requested\":"<<env.requestedSpawns<<",\"inserted\":"<<env.insertedSpawns
      <<",\"width\":"<<sim.map().width<<",\"height\":"<<sim.map().height
      <<",\"scale\":"<<sim.map().metersPerPixel
      <<",\"nativeRewardProfile\":";
    writeRewardProfile(env.config);
    std::cout<<",\"stop_statistics\":{\"vehicles\":"<<sim.stopStatistics().vehicles
      <<",\"totalSeconds\":"<<sim.stopStatistics().totalSeconds
      <<",\"meanSeconds\":"<<sim.stopStatistics().meanSeconds
      <<",\"maxSeconds\":"<<sim.stopStatistics().maxSeconds<<'}'
      <<",\"waiting_vehicles\":"<<std::count_if(sim.entities().begin(),sim.entities().end(),[](const auto& v){return v.speed<0.1;})
      <<",\"observation\":[";
    for(std::size_t i=0;i<features.size();++i){if(i)std::cout<<',';std::cout<<features[i];}
    std::cout<<"],\"policyObservation\":[";
    for(std::size_t i=0;i<policyFeatures.size();++i){if(i)std::cout<<',';std::cout<<policyFeatures[i];}
    std::cout<<"],\"decisionReady\":"<<(env.current.decisionReady?"true":"false")<<",\"selectingGreen\":"<<(env.current.selectingGreen?"true":"false")<<",\"cameraLayout\":[";
    for(std::size_t i=0;i<env.regions.size();++i){if(i)std::cout<<',';std::cout<<'['<<env.regions[i].lightId<<','<<env.regions[i].group<<']';}
    std::cout<<"],\"cameraQueueAgeRule\":\"class_age_v1\",\"cameras\":[";
    for(std::size_t i=0;i<env.regions.size();++i) {
        if(i)std::cout<<',';
        const auto& region=env.regions[i];const auto& q=env.current.lights.at(region.lightId);
        std::cout<<"{\"signalId\":"<<region.lightId<<",\"group\":"<<region.group<<",\"queueCode\":"<<q.category
          <<",\"queueAge\":"<<q.queueAge<<",\"queueChangedAt\":"<<q.queueChanged;
        std::cout<<'}';
    }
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
        if(argc==2 && std::string(argv[1])=="--health") {
            std::cout << "{\"protocol\":1,\"ready\":true}\n" << std::flush;
            return 0;
        }
        std::string schema="traffic_v2";std::vector<char*> args{argv[0]};
        for(int i=1;i<argc;++i){if(std::string(argv[i])=="--app-schema"){if(++i>=argc)throw std::runtime_error("Missing app schema");schema=argv[i];}else args.push_back(argv[i]);}
        auto config=parse(static_cast<int>(args.size()),args.data());Environment env(config);std::string line;
        while(std::getline(std::cin,line)) {
            try {
                std::istringstream command(line);std::string op;command>>op;
                if(op=="RESET") {
                    std::uint32_t seed=config.seed;int policy=0;command>>seed>>policy;env.config.holdControl=policy!=0;env.reset(seed);
                    if(!policy){env.hold.stop(env.lights);env.sim->setTrafficLights(env.lights);env.tracker.update(env.lights,env.sim->entities(),env.regions,0,env.config.queue);env.current=env.snapshot();}
                    frame(env,schema);
                } else if(op=="STEP") {
                    int action=-1;double seconds=0;
                    if(!(command>>action>>seconds)||!std::isfinite(seconds)||seconds<=0||seconds>5)throw std::runtime_error("Invalid simulation step");
                    int submit=1;command>>submit;env.config.submitAction=submit!=0;
                    env.config.displayStep=true;env.config.interval=seconds;bool forced=false;env.step(action,forced);frame(env,schema);
                } else if(op=="QUIT") {env.finish("closed");break;}
                else throw std::runtime_error("Unknown simulation command");
            } catch(const std::exception& error) {std::cout<<"{\"error\":";jsonString(std::cout,error.what());std::cout<<"}\n"<<std::flush;}
        }
    }catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
}
