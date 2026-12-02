// Dedicated cameras keep the sample assignments separate from locally created work.
function addGovernanceExamples(store, projects, people) {
  const data = store.cameraTaskCenter;
  if (data.examplesV1) return;
  const city = store.cities.hz.personalOps ? store.cities.hz : window.SeeTimeOps.ensureCity('hz');
  const stageNames = {base:'基础信息治理', poi:'相机 POI 挂载', event:'事件检测配置'};
  const stages = Object.keys(stageNames);
  const valueReasons = {both:'画面兼顾人流和道路巡查', personal:'画面可观察行人通行情况', governance:'画面适合识别道路异常', none:'画面仅覆盖设备内部通道'};
  if (!city.pois.length) city.pois.push({id:'demo-governance-poi', name:'湖滨步行街', category:'商圈', district:'上城区', parentId:null});
  if (!city.rules.length) city.rules.push({id:'demo-governance-rule', name:'设施异常复核', type:'设施异常', duration:2, threshold:90, enabled:true});
  const exampleLogs = [];
  function recordAction(item, action, actor, time, detail = '') {
    const {id, projectId, batchId, cameraId, stage} = item;
    exampleLogs.push({id:id+'-'+action, projectId, batchId, itemId:id, cameraId, stage, action, actor, time, detail,
      role:actor==='王主任'?'治理管理员':'治理执行人'});
  }
  const created = '2026/12/1 09:00:00', saved = '2026/12/1 11:30:00';
  const submitted = '2026/12/1 14:10:00', reviewed = '2026/12/1 15:20:00';
  const samples = [
    ['public', '湖滨步行街入口核验', 0, 'working', ['东入口','北入口','沿街通道'], ['both','personal','governance']],
    ['public', '庆春路路口画面复核', 1, 'working', ['东向','西向'], ['governance','both']],
    ['public', '延安路公共空间复核', 0, 'ready', ['人行道','路口南侧'], ['personal','governance']],
    ['public', '武林广场停车区域治理', 1, 'submitted', ['车库出口','停车区全景'], ['both','personal']],
    ['public', '凤起路安装点位复核', 0, 'returned', ['西口灯杆','东口灯杆'], ['both','governance']],
    ['public', '湖滨沿线相机抽检', 1, 'passed', ['亲水平台','设备通道'], ['personal','none']],
    ['pilot', '滨江公园巡查点位建档', 1, 'working', ['步道入口','北广场','停车入口'], ['both','governance','personal']],
    ['pilot', '新城道路检测配置复核', 1, 'ready', ['辅路东向','桥下匝道'], ['governance','both']],
    ['pilot', '江边步道相机治理', 0, 'submitted', ['步道南口','休息区'], ['both','personal']],
    ['pilot', '公园出入口位置复核', 1, 'returned', ['入口北侧','出口南侧'], ['personal','both']]
  ];
  samples.forEach(([scope, name, ownerIndex, mode, positions, values], n) => {
    const project = projects.find(p => p.id === 'hz-' + scope);
    const owner = people[ownerIndex], id = 'demo-governance-v1-' + (n+1);
    const task = {id, name, projectId:project.id, projectName:project.name, stages:[...stages], cameraIds:[],
      assigneeId:owner.id, assignee:owner.name, assignees:[owner.name], createdAt:created, createdBy:'王主任',
      excluded:[], taskCount:0, deferred:0};
    const wasSubmitted = ['submitted','returned','passed'].includes(mode);
    if (wasSubmitted) Object.assign(task,{submittedAt:mode === 'returned' ? '' : submitted, submittedBy:owner.name, submissionVersion:1});
    data.batches.push(task);
    positions.forEach((position, k) => {
      let cameraId = 'HZ-G' + String((n+1)*10+k+1).padStart(3,'0');
      while (city.cameras.some(camera => camera.id === cameraId)) cameraId += '-D';
      const cameraName = name.replace(/(入口核验|画面复核|公共空间复核|区域治理|安装点位复核|相机抽检|巡查点位建档|配置复核|相机治理|位置复核)$/, '') + ' · ' + position;
      const value = values[k], awaitingBase = mode === 'working' && k > 0;
      const poi = city.pois[(n+k)%city.pois.length], rule = city.rules[(n+k)%city.rules.length];
      const mounted = !awaitingBase && ['both','personal'].includes(value) && mode !== 'working';
      const configured = !awaitingBase && ['both','governance'].includes(value) && mode !== 'working';
      const camera = {id:cameraId,name:cameraName,governanceExampleProject:project.id,district:CITY_INFO.hz.districts[n%3],
        installationPosition:cameraName+'路侧灯杆',cameraWatermark:position,longitude:120.16152+k*0.001,latitude:30.26378+n*0.0005,
        source:'城市平台',state:'在线',quality:'清晰',checked:'10:32',businessValue:awaitingBase?'unassessed':value,
        valueReason:awaitingBase?'':valueReasons[value],governedAt:awaitingBase?'':saved,personalSubscribed:mounted,governanceSubscribed:configured,
        issues:mode==='working' ? [['转动待核验'],['串流待核验'],['转动待核验','串流待核验']][k] : []};
      city.cameras.push(camera);
      task.cameraIds.push(cameraId);
      const record = {version:mounted?1:0,candidateVersion:1,usageVersion:0,mounts:mounted?[poi.id]:[],
        sources:mounted?{[poi.id]:'manual'}:{},candidates:mounted?[]:[{id:poi.id,reason:'位置与画面场景相符'}],
        analysis:'有结果',analysisTime:saved,analysisError:'',review:mounted?{key:poi.id,version:1,candidateVersion:1,usageVersion:0,actor:owner.name,time:saved}:null,
        excluded:null,note:'',issue:'',decisions:{accepted:[],rejected:[]},history:[],candidatesComplete:true,hiddenRelations:false};
      city.personalOps.records[cameraId]=record;
      const region={id:cameraId+'-region',cameraId,name:position+'检测区域',x:14,y:32,w:68,h:49};
      const config={id:cameraId+'-config',cameraId,name:position+'巡查',type:rule.type,ruleId:rule.id,regionId:region.id,enabled:true};
      if(configured){city.regions.push(region);city.configs.push(config);}
      for(const stage of stages){
        const key=id+'-'+cameraId+'-'+stage;
        const common={id:key,batchId:id,batchName:name,projectId:project.id,projectName:project.name,cameraId,cameraName,district:camera.district,stage,stageName:stageNames[stage],assigneeId:owner.id,assignee:owner.name};
        const applicable=stage==='base'||(stage==='poi'?['both','personal']:['both','governance']).includes(value);
        if(stage!=='base' && (awaitingBase || !applicable)){
          data.plans.push({...common,status:awaitingBase?'待基础信息治理':'不适用',reason:awaitingBase?'等待基础信息和价值结论':(stage==='poi'?'个人版无价值，无需 POI 挂载':'治理版无价值，无需事件配置')});
          if(awaitingBase)task.deferred++;
          continue;
        }
        const done=mode!=='working'||(stage==='base'&&!awaitingBase);
        const item={...common,packageId:id,packageLabel:name,originalAssigneeId:owner.id,originalAssignee:owner.name,createdAt:created,
          statusCode:done?'complete':'pending',status:done?'已完成':'待处理',submissions:[],audits:[]};
        if (!done && k===0 && stage===(value==='governance'?'event':'poi')) {
          item.statusCode='active'; item.status='处理中';
        }
        data.items.push(item);task.taskCount++;
        recordAction(item,'任务已分配','王主任',created,owner.name);
        if (item.statusCode==='active') recordAction(item,'进入任务工作区',owner.name,saved);
        if(!done)continue;
        const snapshot=stage==='base'?{name:cameraName,district:camera.district,installationPosition:camera.installationPosition,
          valueReason:camera.valueReason,longitude:camera.longitude,latitude:camera.latitude,cameraWatermark:position,businessValue:value,governedAt:saved}:
          stage==='poi'?{mounts:[poi.id],sources:{[poi.id]:'manual'},version:1,selectedPois:[poi.name]}:{config:{...config},region:{...region},rule:{...rule}};
        const receipt={version:1,operator:owner.name,role:'治理执行人',time:saved,stage,cameraId,cameraName,snapshot};
        recordAction(item,'业务成果已保存',owner.name,saved,'版本 1');
        if(wasSubmitted){
          receipt.submittedAt=submitted;
          recordAction(item,'提交治理任务',owner.name,submitted,'第 1 次提交');
        }
        Object.assign(item,{currentSubmission:receipt,submissions:[receipt],completedAt:saved,lastSavedAt:saved});
        if(wasSubmitted && !(mode==='returned'&&k===0))item.sealedVersion=1;
        const returned=mode==='returned'&&k===0&&stage==='base';
        if(!returned && mode!=='passed')continue;
        const issue=returned?'请核对灯杆所在的道路方向，并补全安装位置。':'';
        const audit={id:key+'-review',itemId:key,batchId:id,projectId:project.id,cameraId,cameraName,stage,executor:owner.name,
          submissionVersion:1,auditor:'王主任',time:reviewed,result:returned?'不合格':'通过',returnScope:'camera',issue,submission:structuredClone(receipt)};
        audit.affectedItemIds=returned?stages.filter(s=>s==='base'||(s==='poi'?mounted:configured)).map(s=>id+'-'+cameraId+'-'+s):[];
        recordAction(item,returned?'抽查退回相机':'质量抽查通过','王主任',reviewed,issue||'提交 v1');
        item.audits.push(audit);data.audits.push(audit);item.lastAuditedVersion=1;
        if(returned){delete item.completedAt;item.statusCode='rework';item.status='待整改';item.issue={title:'抽查退回整改',description:issue,reporter:'王主任',time:reviewed,auditId:audit.id};}
      }
    });
  });
  data.logs.push(...exampleLogs.reverse());
  data.examplesV1=true;
}
