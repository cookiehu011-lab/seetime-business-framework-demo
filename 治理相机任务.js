/* Project-scoped governance task center. Business records remain in the existing shared demo store. */
(() => {
  'use strict';

  const STAGES = {
    base: { label: '基础信息治理', route: 'cameras' },
    poi: { label: '相机 POI 挂载', route: 'bindings' },
    event: { label: '事件检测配置', route: 'govData' }
  };
  const PEOPLE = [
    { id: 'worker-lee', name: '李同学', roleId: 'govOutsourceWorkerA' },
    { id: 'worker-chen', name: '陈同学', roleId: 'govOutsourceWorkerB' }
  ];
  const TASK_ROUTES = ['workspace', 'projects', 'cameraTasks', 'cameras', 'bindings', 'govData'];
  const labels = { pending: '待处理', active: '处理中', complete: '已完成', rework: '待整改', reworking: '整改中', team: '待分派' };

  MODULES.cameraTasks = { name: '治理相机任务', icon: 'govern', group: 'platform' };
  if (!PLATFORM_ROUTES.includes('cameraTasks')) PLATFORM_ROUTES.splice(2, 0, 'cameraTasks');
  const taskRole = (name, person, desc, allowed = TASK_ROUTES) => ({ name, person, desc, allowed: [...allowed], cities: ['hz'], home: 'cameraTasks' });
  ROLES.govProjectManager = taskRole('治理管理员', '王主任', '创建任务 · 分配治理人 · 质量抽查', ['workspace', 'projects', 'projectOverview', 'projectConfig', 'cameraTasks']);
  ROLES.govOutsourceWorkerA = taskRole('治理执行人', '李同学', '执行相机任务 · 处理整改');
  ROLES.govOutsourceWorkerB = taskRole('治理执行人', '陈同学', '执行相机任务 · 处理整改');
  const executorRoles = ['govOutsourceWorkerA', 'govOutsourceWorkerB'];
  for (const [id, profile] of Object.entries(ROLES)) {
    if (!executorRoles.includes(id) && profile.allowed.includes('workspace') && !profile.allowed.includes('cameraTasks')) profile.allowed.push('cameraTasks');
  }

  store.cameraTaskCenter ||= { version: 1, batches: [], items: [], plans: [], audits: [], logs: [] };
  const center = () => {
    store.cameraTaskCenter ||= { version: 1, batches: [], items: [], plans: [], audits: [], logs: [] };
    for (const key of ['batches', 'items', 'plans', 'audits', 'logs']) store.cameraTaskCenter[key] ||= [];
    return store.cameraTaskCenter;
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  // Earlier assignments shared a batch across owners. Keep camera, receipt and audit IDs
  // while giving each owner an independently submittable task.
  function migrateSharedBatches() {
    const data = center();
    if (data.version >= 2) return;
    data.batches = data.batches.flatMap(batch => {
      const items = data.items.filter(item => item.batchId === batch.id);
      const plans = data.plans.filter(plan => plan.batchId === batch.id);
      const ownerByCamera = new Map(items.map(item => [item.cameraId, item.assigneeId]));
      const owners = [...new Set(ownerByCamera.values())];
      if (!owners.length) owners.push('team');
      return owners.map((owner, index) => {
        const assignee = PEOPLE.find(person => person.id === owner)?.name || '待指定治理人';
        const id = index ? batch.id + '-owner-' + owner : batch.id;
        const name = owners.length > 1 ? batch.name + ' · ' + assignee : batch.name;
        const belongs = cameraId => (ownerByCamera.get(cameraId) || owners[0]) === owner;
        const assigned = items.filter(item => belongs(item.cameraId));
        for (const item of assigned) {
          Object.assign(item, { batchId: id, batchName: name, packageId: id, assigneeId: owner, assignee });
          if (item.statusCode === 'complete' && item.currentSubmission && item.lastAuditedVersion === item.currentSubmission.version) {
            item.sealedVersion = item.currentSubmission.version;
          }
          for (const audit of item.audits || []) audit.batchId = id;
        }
        for (const records of [plans, data.audits, data.logs]) {
          for (const record of records) {
            if (record.batchId === batch.id && record.cameraId && belongs(record.cameraId)) record.batchId = id;
          }
        }
        const pending = plans.filter(plan => belongs(plan.cameraId) && plan.status === '待基础信息治理').length;
        const task = { ...batch, id, name, assigneeId: owner, assignee, assignees: [assignee],
          cameraIds: (batch.cameraIds || []).filter(belongs), taskCount: assigned.length, deferred: pending,
          excluded: (batch.excluded || []).filter(entry => belongs(entry.cameraId)) };
        if (!pending && assigned.length && assigned.every(item => item.sealedVersion)) {
          task.submittedAt = assigned.find(item => item.lastSubmittedAt)?.lastSubmittedAt || batch.createdAt;
        }
        return task;
      });
    });
    data.version = 2;
  }
  function normalizeTaskNames() {
    const data = center();
    if (data.namesNormalized || !data.batches.length) return;
    const families = new Map();
    // Earlier multi-owner migrations retained the original ID on the first task.
    for (const task of data.batches) {
      const root = task.id.split('-owner-')[0];
      if (!families.has(root)) families.set(root, []);
      families.get(root).push(task);
    }
    const names = new Map();
    for (const family of families.values()) {
      for (const [index, task] of family.entries()) {
        let name = task.name;
        if (family.length > 1) {
          const suffix = [...PEOPLE.map(person => person.name), '待指定治理人'].find(person => name.endsWith(' · ' + person));
          if (suffix) name = name.slice(0, -(suffix.length + 3)) + ' · ' + String(index + 1).padStart(2, '0');
        }
        if (name.startsWith(task.projectName)) {
          const match = name.slice(task.projectName.length).match(/^治理(?:批次|任务)\s+(\d+)( · \d+)?$/);
          if (match) name = '治理任务 ' + match[1] + (match[2] || '');
        }
        if (name !== task.name) {
          names.set(task.id, { from: task.name, to: name });
          task.name = name;
        }
      }
    }
    for (const item of data.items) {
      const renamed = names.get(item.batchId);
      if (!renamed) continue;
      item.batchName = renamed.to;
      if (item.packageLabel === renamed.from) item.packageLabel = renamed.to;
    }
    data.namesNormalized = true;
  }
  const taskState = { homeStatus: '全部任务', tab: 'overview', batchId: '', filter: 'all', stage: 'all', search: '', selectedId: '', projectId: 'all', wizard: null, pendingSave: null };
  const taskRoleKind = () => executorRoles.includes(store.session.role) ? 'worker' : can('cameraTasks') ? 'manager' : '';
  const personIdForRole = () => store.session.role === 'govOutsourceWorkerA' ? 'worker-lee'
    : store.session.role === 'govOutsourceWorkerB' ? 'worker-chen' : '';
  const timeNow = () => new Date().toLocaleString('zh-CN', { hour12: false });
  const activeTask = item => ['待处理', '处理中', '受阻', '待整改', '整改中', '待分派'].includes(item.status);
  const aiDone = (cam, stage) => {
    const value = stage === 'base' ? cam.aiGovernanceStatus || cam.aiBaseStatus
      : stage === 'poi' ? cam.aiPoiMountStatus || cam.aiMountStatus : cam.aiEventConfigStatus || cam.aiEventStatus;
    return ['已完成', 'AI 已完成', '已治理', 'done', 'completed'].includes(String(value || ''));
  };
  function occupiedStages(projectId, exceptTaskId = '') {
    const data = center();
    const activeIds = new Set(data.batches.filter(task => task.projectId === projectId && task.id !== exceptTaskId && !task.submittedAt).map(task => task.id));
    const occupied = new Set();
    for (const item of data.items) {
      if (activeIds.has(item.batchId) && !heldBy(batchFor(item), item.cameraId).some(link => link.taskId === exceptTaskId) && item.statusCode !== 'skipped' && !item.sealedVersion) occupied.add(item.cameraId + '/' + item.stage);
    }
    for (const plan of data.plans) {
      if (activeIds.has(plan.batchId) && !heldBy(batchFor(plan), plan.cameraId).some(link => link.taskId === exceptTaskId) && plan.status === '待基础信息治理') occupied.add(plan.cameraId + '/' + plan.stage);
    }
    return occupied;
  }
  const taskProject = id => visibleProjects().find(project => project.id === id) || null;
  const taskProjects = () => visibleProjects();
  function eligibleOwners(projectId) {
    const project = taskProject(projectId);
    return project ? PEOPLE.filter(person => ROLES[person.roleId]?.cities.includes(project.cityKey)) : [];
  }
  const taskCameras = projectId => camerasForProject(taskProject(projectId));
  const taskCity = projectId => store.cities[taskProject(projectId)?.cityKey] || city();
  const taskInfo = projectId => CITY_INFO[taskProject(projectId)?.cityKey] || info();
  const taskScopeIds = () => taskState.projectId === 'all' ? new Set(taskProjects().map(project => project.id)) : new Set([taskState.projectId]);
  const scopedItems = () => center().items.filter(item => taskScopeIds().has(item.projectId));
  const scopedBatches = () => center().batches.filter(batch => taskScopeIds().has(batch.projectId));
  const scopedAudits = () => center().audits.filter(audit => taskScopeIds().has(audit.projectId));
  const cameraById = (id, projectId) => taskCameras(projectId).find(cam => cam.id === id);
  const currentCameraName = item => cameraById(item.cameraId, item.projectId)?.name || item.cameraName || item.cameraId;
  const hasBusinessValue = cam => ['personal', 'governance', 'both', 'none'].includes(cam.businessValue) && !!cam.governedAt;
  const isPersonalValuable = cam => ['personal', 'both'].includes(cam.businessValue);
  const isGovernanceValuable = cam => ['governance', 'both'].includes(cam.businessValue);

  function eligibility(cam, stage, plannedStages = [], exceptTaskId = '', occupied = null) {
    if (!cam) return { ok: false, future: false, reason: '相机不在当前项目' };
    occupied ||= occupiedStages(cam.projectId, exceptTaskId);
    if (occupied.has(cam.id + '/' + stage)) return { ok: false, future: false, reason: '已有进行中的同类任务' };
    if (aiDone(cam, stage)) return { ok: false, future: false, reason: 'AI 已完成此阶段' };
    if (stage === 'base') return { ok: true, future: false, reason: '' };
    const awaitsBase = plannedStages.includes('base') && !aiDone(cam, 'base') && !occupied.has(cam.id + '/base');
    if (awaitsBase) return { ok: true, future: true, reason: '等待基础信息和价值结论' };
    if (!hasBusinessValue(cam)) return { ok: false, future: false, reason: '基础信息与价值结论尚未完成' };
    if (stage === 'poi' && !isPersonalValuable(cam)) return { ok: false, future: false, reason: '个人版无价值，无需 POI 挂载' };
    if (stage === 'event' && !isGovernanceValuable(cam)) return { ok: false, future: false, reason: '治理版无价值，无需事件配置' };
    return { ok: true, future: false, reason: '' };
  }

  function log(item, action, detail = '') {
    const entry = { id: `tl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, projectId: item.projectId, batchId: item.batchId, itemId: item.id, cameraId: item.cameraId, stage: item.stage, action, detail, actor: role().person, role: role().name, time: timeNow() };
    center().logs.unshift(entry);
    center().logs = center().logs.slice(0, 500);
    return entry;
  }
  function batchFor(item) { return center().batches.find(batch => batch.id === item.batchId); }
  function taskStageStatus(item) { return labels[item.statusCode] || item.status; }
  function taskStatus(item, code) { item.statusCode = code; item.status = labels[code]; if (code !== 'complete') delete item.completedAt; }
  const exampleCameraIssues = {
    'HZ-C01': ['转动待核验'],
    'HZ-C02': ['串流待核验'],
    'HZ-C03': ['转动待核验', '串流待核验']
  };
  function cameraIssues(cam) {
    return Array.isArray(cam.issues) ? cam.issues : exampleCameraIssues[cam.id] || [];
  }
  function isReviewCamera(cam) {
    return cameraIssues(cam).some(issue => ['转动待核验', '串流待核验'].includes(issue));
  }
  function currentWorkloads() {
    const cameras = new Map(PEOPLE.map(person => [person.id, new Set()]));
    const data = center();
    const pendingTasks = new Set(data.batches.filter(task => !task.submittedAt).map(task => task.id));
    for (const item of data.items) {
      if (pendingTasks.has(item.batchId) && !item.sealedVersion && !['complete', 'skipped'].includes(item.statusCode)) {
        cameras.get(item.assigneeId)?.add(JSON.stringify([item.projectId, item.cameraId]));
      }
    }
    return new Map([...cameras].map(([id, ids]) => [id, ids.size]));
  }
  function allocationPlan(wizard, summary) {
    const pending = currentWorkloads();
    const loads = eligibleOwners(wizard.projectId).filter(person => wizard.people.includes(person.id)).map(person => ({
      ...person, pending: pending.get(person.id), added: 0, review: 0, cameraIds: []
    }));
    const eligible = new Set([...summary.immediate, ...summary.future].map(entry => entry.cam.id));
    const cameras = summary.cameras.filter(cam => eligible.has(cam.id));
    const sorted = cameras.sort((a, b) => Number(isReviewCamera(b)) - Number(isReviewCamera(a)));
    for (const cam of sorted) {
      if (!loads.length) break;
      const score = person => person.added + (wizard.distribution === 'balance' || isReviewCamera(cam) ? person.pending : 0);
      const owner = loads.reduce((best, candidate) => {
        const difference = score(candidate) - score(best);
        return difference < 0 || difference === 0 && candidate.review < best.review ? candidate : best;
      });
      owner.added++;
      if (isReviewCamera(cam)) owner.review++;
      owner.cameraIds.push(cam.id);
    }
    return loads;
  }
  function taskItem(batch, cam, stage, assignee, packageInfo, inheritedFrom = '') {
    const id = `gt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const item = { id, batchId: batch.id, batchName: batch.name, projectId: batch.projectId, projectName: batch.projectName, cameraId: cam.id, cameraName: cam.name, district: cam.district, stage, stageName: STAGES[stage].label, assigneeId: assignee.assigneeId, assignee: assignee.assignee, originalAssigneeId: assignee.assigneeId === 'team' ? '' : assignee.assigneeId, originalAssignee: assignee.assigneeId === 'team' ? '' : assignee.assignee, statusCode: assignee.assigneeId === 'team' ? 'team' : 'pending', status: labels[assignee.assigneeId === 'team' ? 'team' : 'pending'], packageId: packageInfo.id, packageLabel: packageInfo.label, createdAt: timeNow(), submissions: [], audits: [], issue: null, inheritedFrom };
    center().items.unshift(item);
    return item;
  }
  function createBatch(wizard) {
    if (taskRoleKind() !== 'manager') throw new Error('仅治理管理员可以创建任务。');
    const project = taskProject(wizard.projectId);
    if (!project || !wizard.cameraIds.length || !wizard.stages.length) throw new Error('请选择项目、相机与治理阶段。');
    const summary = wizardSummary(wizard);
    const allocations = allocationPlan(wizard, summary).filter(person => person.added);
    const owners = eligibleOwners(project.id);
    if (!owners.length) throw new Error('当前项目没有可分配的治理人。');
    if (wizard.people.some(id => !owners.some(person => person.id === id))) throw new Error('人员项目权限已变化，请重新选择治理人。');
    if (!wizard.people.length) throw new Error('请选择至少一位治理人员。');
    if (!allocations.length) throw new Error('所选范围没有可分配的步骤，请调整范围或阶段。');
    if (summary.invalid.length && !wizard.acknowledged) throw new Error('请先核对排除原因。');
    const before = copy(center());
    const name = String(wizard.name || '').trim() || '治理任务 ' + (center().batches.length + 1);
    const taskIds = [];
    for (const person of allocations) {
      const ids = new Set(person.cameraIds);
      const excluded = summary.invalid.filter(entry => ids.has(entry.cam.id));
      const future = summary.future.filter(entry => ids.has(entry.cam.id));
      const immediate = summary.immediate.filter(entry => ids.has(entry.cam.id));
      const batch = {
        id: 'gtask-' + Date.now().toString(36) + '-' + person.id + '-' + Math.random().toString(36).slice(2, 8), projectId: project.id, projectName: project.name,
        name: allocations.length > 1 ? name + ' · ' + String(taskIds.length + 1).padStart(2, '0') : name,
        stages: [...wizard.stages], cameraIds: person.cameraIds, assigneeId: person.id, assignee: person.name,
        assignees: [person.name], createdAt: timeNow(), createdBy: role().person, distribution: wizard.distribution,
        excluded: excluded.map(({ cam, stage, reason }) => ({ cameraId: cam.id, cameraName: cam.name, stage, stageName: STAGES[stage].label, reason })),
        deferred: future.length, taskCount: immediate.length
      };
      center().batches.unshift(batch);
      taskIds.push(batch.id);
      for (const {cam, stage} of immediate) {
        const item = taskItem(batch, cam, stage, { assigneeId: person.id, assignee: person.name }, { id: batch.id, label: batch.name });
        log(item, '任务已分配', person.name);
      }
      for (const {cam, stage, reason, ok} of [...future, ...excluded]) {
        center().plans.push({ id: 'plan-' + batch.id + '-' + cam.id + '-' + stage,
          batchId: batch.id, projectId: project.id, cameraId: cam.id, cameraName: cam.name, stage,
          stageName: STAGES[stage].label, assigneeId: person.id, assignee: person.name,
          status: ok ? '待基础信息治理' : '不适用', reason });
      }
      log({ projectId: project.id, batchId: batch.id, id: batch.id, cameraId: '', stage: '' }, '任务已创建', person.name + ' · ' + ids.size + ' 台相机');
    }
    if (!persist()) { store.cameraTaskCenter = before; throw new Error('任务未保存，请重试。'); }
    taskState.wizard = null;
    taskState.tab = 'batches';
    taskState.projectId = project.id;
    taskState.homeStatus = '全部任务';
    taskState.batchId = taskIds.length === 1 ? taskIds[0] : '';
    render();
    notify('已创建 ' + taskIds.length + ' 个任务并分配给治理人员');
  }
  function plansFor(batchId) { return center().plans.filter(plan => plan.batchId === batchId); }
  function heldBy(batch, cameraId) {
    return (batch?.waitingOn || []).filter(link => !cameraId || link.cameraId === cameraId);
  }
  function taskEditable(item) {
    if (!item || taskRoleKind() !== 'worker' || item.assigneeId !== personIdForRole()) return false;
    const batch = batchFor(item);
    return !!batch && !heldBy(batch, item.cameraId).length && !batch.submittedAt && !item.sealedVersion && taskScopeIds().has(item.projectId)
      && ['pending', 'active', 'complete', 'rework', 'reworking'].includes(item.statusCode);
  }
  function taskReady(batch) {
    if (!batch || batch.submittedAt || heldBy(batch).length || plansFor(batch.id).some(plan => plan.status === '待基础信息治理')) return false;
    const applicable = center().items.filter(item => item.batchId === batch.id && item.statusCode !== 'skipped');
    return applicable.length > 0 && applicable.every(item => item.statusCode === 'complete' && item.currentSubmission);
  }
  function batchStatus(batch) {
    if (batch.submittedAt) return '已提交';
    if (taskReady(batch)) return '待提交';
    const items = center().items.filter(item => item.batchId === batch.id);
    if (items.some(item => ['rework', 'reworking'].includes(item.statusCode))) return '待整改';
    if (items.some(item => item.statusCode === 'team')) return '待分派';
    return '治理中';
  }
  function submitOwnedTask(id) {
    const batch = scopedBatches().find(entry => entry.id === id);
    const items = center().items.filter(item => item.batchId === id);
    if (taskRoleKind() !== 'worker' || !batch || !items.length || items.some(item => item.assigneeId !== personIdForRole())) throw new Error('仅当前任务的治理人可以提交。');
    if (!taskReady(batch)) throw new Error(batch.submittedAt ? '该任务已经提交。' : '请先完成所有相机的可操作步骤。');
    const before = copy(center());
    batch.submittedAt = timeNow();
    for (const other of center().batches) {
      if (other.waitingOn) other.waitingOn = other.waitingOn.filter(link => link.taskId !== id);
    }
    batch.submittedBy = role().person;
    batch.submissionVersion = (batch.submissionVersion || 0) + 1;
    for (const item of items) {
      if (item.statusCode === 'complete' && item.sealedVersion !== item.currentSubmission.version) {
        item.sealedVersion = item.currentSubmission.version;
        item.currentSubmission.submittedAt = batch.submittedAt;
        const saved = item.submissions.find(entry => entry.version === item.sealedVersion);
        if (saved) saved.submittedAt = batch.submittedAt;
      }
    }
    log(items[0], '提交治理任务', `第 ${batch.submissionVersion} 次提交 · ${new Set(items.map(item => item.cameraId)).size} 台相机`);
    if (!persist()) { store.cameraTaskCenter = before; throw new Error('提交未保存，请重试。'); }
    closeOverlay(); render(); notify('任务已提交，治理成果已锁定');
  }
  function createDownstreamFromBase(item, cam) {
    const batch = batchFor(item);
    for (const stage of ['poi', 'event']) {
      if (!batch?.stages.includes(stage)) continue;
      const matches = entry => entry.batchId === batch.id && entry.cameraId === item.cameraId && entry.stage === stage;
      let plan = center().plans.find(matches);
      const existing = center().items.find(matches);
      if (existing?.sealedVersion) continue;
      const check = eligibility(cam, stage, [], batch.id);
      const noValue = stage === 'event' ? !isGovernanceValuable(cam) : !isPersonalValuable(cam);
      const reason = noValue ? (stage === 'event' ? '治理版无价值，无需事件配置' : '个人版无价值，无需 POI 挂载') : check.reason;
      if (!check.ok || noValue) {
        if (existing) { taskStatus(existing, 'skipped'); existing.skipReason = reason; existing.issue = null; }
        if (!plan) {
          plan = { id: `plan-${batch.id}-${cam.id}-${stage}`, batchId: batch.id, projectId: item.projectId, cameraId: cam.id, cameraName: cam.name, stage, stageName: STAGES[stage].label };
          center().plans.push(plan);
        }
        plan.status = '不适用'; plan.reason = reason;
        continue;
      }
      if (existing?.statusCode === 'skipped') {
        taskStatus(existing, 'pending');
        delete existing.skipReason;
        existing.currentSubmission = null;
      } else if (!existing) {
        const assigned = { assigneeId: item.assigneeId, assignee: item.assignee };
        const next = taskItem(batch, cam, stage, assigned, { id: item.packageId, label: item.packageLabel }, item.id);
        log(next, '基础信息完成，生成后续步骤', item.assignee);
      }
      if (plan) { plan.status = '已生成任务'; plan.reason = ''; }
    }
    batch.deferred = plansFor(batch.id).filter(plan => plan.status === '待基础信息治理').length;
  }

  function businessSnapshot(item) {
    const projectCity = taskCity(item.projectId);
    const cam = projectCity.cameras.find(record => record.id === item.cameraId) || {};
    if (item.stage === 'base') return { name: cam.name, district: cam.district, installationPosition: cam.installationPosition, longitude: cam.longitude, latitude: cam.latitude, cameraWatermark: cam.cameraWatermark, businessValue: cam.businessValue, valueReason: cam.valueReason, governedAt: cam.governedAt };
    if (item.stage === 'poi') {
      const record = projectCity.personalOps?.records?.[item.cameraId] || {};
      return { mounts: copy(record.mounts || []), sources: copy(record.sources || {}), version: record.version || 0, review: copy(record.review || null), selectedPois: (record.mounts || []).map(id => projectCity.pois.find(poi => poi.id === id)?.name).filter(Boolean) };
    }
    const config = projectCity.configs.find(entry => entry.cameraId === item.cameraId);
    const region = config && projectCity.regions.find(entry => entry.id === config.regionId);
    const rule = config && projectCity.rules.find(entry => entry.id === config.ruleId);
    return { config: copy(config || null), region: copy(region || null), rule: copy(rule || null) };
  }

  function submitTaskReceipt(pending) {
    const item = center().items.find(entry => entry.id === pending.itemId);
    if (!item || item.cameraId !== pending.cameraId || item.projectId !== currentProject()?.id || item.stage !== pending.stage || !taskEditable(item)) return false;
    const snapshot = businessSnapshot(item);
    const cam = taskCity(item.projectId).cameras.find(entry => entry.id === item.cameraId);
    if (cam && item.stage === 'poi' && snapshot.mounts.length) cam.personalSubscribed = true;
    if (cam && item.stage === 'event' && snapshot.config) cam.governanceSubscribed = true;
    const version = (item.submissions.at(-1)?.version || 0) + 1;
    const receipt = { version, operator: role().person, role: role().name, time: timeNow(), stage: item.stage, cameraId: item.cameraId, cameraName: currentCameraName(item), recordVersion: snapshot.version || version, snapshot };
    item.submissions.push(receipt);
    item.currentSubmission = receipt;
    item.lastSavedAt = receipt.time;
    item.completedAt = receipt.time;
    taskStatus(item, 'complete');
    item.issue = null;
    log(item, '业务成果已保存', `版本 ${version} · ${role().person}`);
    if (item.stage === 'base') createDownstreamFromBase(item, cameraById(item.cameraId, item.projectId));
    const batch = batchFor(item);
    if (batch) batch.taskCount = Math.max(batch.taskCount, center().items.filter(entry => entry.batchId === batch.id).length);
    return true;
  }

  function beginBusinessSave(item, callback) {
    const previous = taskState.pendingSave;
    taskState.pendingSave = { itemId: item.id, cameraId: item.cameraId, projectId: item.projectId, stage: item.stage, recorded: false, persisted: false, taskBefore: copy(center()), storeBefore: copy(store) };
    try {
      const result = callback();
      const pending = taskState.pendingSave;
      if (!pending.persisted || !pending.recorded) {
        if (pending.storeBefore) Object.assign(store, pending.storeBefore);
        else store.cameraTaskCenter = pending.taskBefore;
        throw new Error('业务成果未成功保存，任务仍保持未完成。');
      }
      setTimeout(() => {
        if (state.cameraTaskContext?.itemId !== item.id || state.route === 'cameraTasks') return;
        const steps = cameraSteps(item.batchId, item.cameraId);
        const finished = steps.find(step => step.stage === item.stage);
        const next = steps.find(step => step.canOpen && step.state !== 'done');
        if (next) {
          writeTask(item.batchId, () => {
            enterTask(center().items.find(entry => entry.id === next.item.id));
            if (state.cameraTaskContext?.itemId === next.item.id) notify(`第 ${finished.index} 步已完成，进入第 ${next.index} 步：${next.label}`);
          });
          return;
        }
        state.cameraTaskContext = null;
        state.detail = null;
        navigate('cameraTasks');
        const remaining = steps.filter(step => step.state !== 'done');
        if (!remaining.length) notify('该相机可操作步骤已完成，提交任务前仍可编辑');
        else if (remaining.every(step => step.state === 'skipped')) {
          const reasons = [...new Set(remaining.map(step => step.reason))].join('；');
          notify(`第 ${finished.index} 步已完成，后续步骤不适用：${reasons}`);
        } else if (remaining.some(step => step.state === 'waiting')) {
          notify(`第 ${finished.index} 步已完成，后续步骤待前置`);
        } else notify(`第 ${finished.index} 步已完成`);
      }, 0);
      return result;
    } catch (error) {
      if (taskState.pendingSave && !taskState.pendingSave.persisted && taskState.pendingSave.storeBefore) Object.assign(store, taskState.pendingSave.storeBefore);
      throw error;
    } finally { taskState.pendingSave = previous; }
  }

  // Governance operations share the platform store with the camera forms.
  // Serialize their read/check/write cycle across tabs, retaining this tab's persona.
  const workspaceKey = 'seetime-workspace-v4';
  let knownRevision = center().writeRevision || '';
  let writing = false;
  function refreshTaskData(latest = JSON.parse(localStorage.getItem(workspaceKey) || 'null')) {
    if (!latest || (latest.cameraTaskCenter?.writeRevision || '') === knownRevision) return false;
    const session = store.session;
    Object.assign(store, latest, { session });
    knownRevision = center().writeRevision || '';
    linkExampleCameras();
    return true;
  }
  function taskWriteStamp(data, id) {
    if (!id) return '';
    return JSON.stringify([data.batches.find(task => task.id === id), data.items.filter(item => item.batchId === id)]);
  }
  async function writeTask(id, apply) {
    if (!navigator.locks) { notify('当前浏览器不支持安全保存任务，请使用最新版浏览器打开平台。'); return; }
    const previous = taskWriteStamp(center(), id);
    try {
      await navigator.locks.request('seetime-governance-workspace', () => {
        refreshTaskData();
        if (previous !== taskWriteStamp(center(), id)) {
          const owner = center().batches.find(task => task.id === id);
          const reason = owner && taskRoleKind() === 'worker' && owner.assigneeId !== personIdForRole()
            ? '任务已转交给' + owner.assignee : '任务已更新，请重新打开';
          state.cameraTaskContext = null; state.detail = null;
          closeOverlay(); navigate('cameraTasks'); notify(reason + '，本次修改未保存。');
          return;
        }
        writing = true;
        try { apply(); } finally { writing = false; }
      });
    } catch (error) { notify(error.message || '任务保存失败，请刷新后重试。'); }
  }
  function guardTaskWrite(event) {
    if (writing || event.defaultPrevented) return;
    const el = event.target, ctx = state.cameraTaskContext;
    const form = event.type === 'submit' ? el : null;
    const button = form ? null : el.closest?.('[data-task-action],[data-map],[data-action="toggle-config"]');
    const action = button?.dataset.taskAction;
    const adminForm = form?.matches('[data-task-final-submit],[data-task-assign],[data-task-audit]');
    const businessForm = ctx && form?.matches('[data-form="camera-governance"],[data-form="record"],[data-map-form],[data-task-first-config]');
    const businessButton = ctx && button?.matches('[data-map],[data-action="toggle-config"]');
    if (!adminForm && !businessForm && !businessButton && !['open','wizard-publish','change-owner','audit','submit-task'].includes(action)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const itemId = ctx?.itemId || form?.dataset.taskAudit || (action === 'open' && button.dataset.id);
    const id = form?.dataset.taskAssign || form?.dataset.taskFinalSubmit || center().items.find(item => item.id === itemId)?.batchId;
    const submitter = event.submitter;
    writeTask(id, () => {
      if (!el.isConnected) return;
      if (form) form.requestSubmit(submitter || undefined);
      else button.click();
    });
  }
  window.addEventListener('storage', event => {
    if (event.key !== workspaceKey || state.route !== 'cameraTasks' || state.cameraTaskContext || activeOverlay || taskState.wizard) return;
    if (refreshTaskData()) render();
  });
  window.addEventListener('submit', guardTaskWrite, true);
  window.addEventListener('click', guardTaskWrite, true);
  const previousSessionSave = persistSession;
  persistSession = function () {
    try { if (!state.cameraTaskContext && !writing) refreshTaskData(); }
    catch { notify('当前会话未保存，本机存储不可用'); return false; }
    return previousSessionSave();
  };
  const previousPersist = persist;
  persist = function () {
    const pending = taskState.pendingSave;
    let before = null;
    if (pending && state.cameraTaskContext?.itemId === pending.itemId) {
      before = copy(center());
      pending.recorded = submitTaskReceipt(pending);
    }
    if (!writing) {
      // A session/navigation save elsewhere in the platform must not roll
      // back another tab's newer task or camera result.
      let latest;
      try { latest = JSON.parse(localStorage.getItem(workspaceKey) || 'null'); } catch { return false; }
      if (latest && (latest.cameraTaskCenter?.writeRevision || '') !== knownRevision) {
        refreshTaskData(latest);
        state.cameraTaskContext = null;
        setTimeout(() => { closeOverlay(); render(); notify('任务已在其他页面更新。本次操作未保存，请核对后重试。'); }, 0);
        return false;
      }
    }
    const revision = center().writeRevision;
    if (writing) center().writeRevision = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const stored = previousPersist();
    if (stored) knownRevision = center().writeRevision || '';
    else center().writeRevision = revision;
    if (pending && state.cameraTaskContext?.itemId === pending.itemId) {
      pending.persisted = stored;
      if (!stored && before) store.cameraTaskCenter = before;
    }
    return stored;
  };

  const previousModuleWorkspace = moduleWorkspace;
  function cameraReturnNote(steps) {
    const issue = steps.map(step => step.item?.issue).find(issue => issue?.auditId);
    if (!issue) return '';
    const audit = center().audits.find(row => row.id === issue.auditId);
    return `<div class="gt-remediation"><b>${audit?.returnScope === 'package' ? '整项退回' : '单台退回'} · 整改要求</b><span>${esc(issue.description)}</span></div>`;
  }
  function taskContextBar() {
    const ctx = state.cameraTaskContext;
    if (!ctx) return '';
    const item = center().items.find(entry => entry.id === ctx.itemId);
    if (!item) return '';
    const steps = cameraSteps(item.batchId, item.cameraId);
    const current = steps.find(step => step.stage === item.stage);
    return `<section class="gt-context gt-operation-head"><div><strong>${esc(currentCameraName(item))}</strong><small>${esc(item.batchName)} · 第 ${current?.index} / ${steps.length} 步</small></div>${stepStrip(steps, item.stage)}${cameraReturnNote(steps)}<aside><button type="button" class="button small" data-task-action="return">返回治理任务</button></aside></section>`;
  }
  function firstEventSetup(item) {
    const rules = city().rules.map(rule => [rule.id, rule.type + ' · ' + rule.name]);
    const areas = city().regions.filter(area => area.cameraId === item.cameraId).map(area => [area.id, area.name]);
    areas.push(['full', '整个相机画面']);
    return `<section class="box"><div class="box-title"><h2>创建检测配置</h2></div><form data-task-first-config="${esc(item.id)}" class="detail-content">
      <div class="form-grid">${field('配置名称', 'name', '', 'text', [], '', 'required maxlength="50"')}
      ${field('检测类型与规则', 'ruleId', rules[0]?.[0], 'select', rules, '', 'required')}
      ${field('检测区域', 'regionId', areas[0][0], 'select', areas, '', 'required')}</div>
      <div class="form-error" data-task-error role="alert" hidden></div><button class="button primary" type="submit">保存</button></form></section>`;
  }
  moduleWorkspace = function (content) {
    const ctx = state.cameraTaskContext;
    if (ctx?.stage === 'event' && state.route === 'govData' && !city().configs.some(config => config.cameraId === ctx.cameraId)) {
      const item = center().items.find(entry => entry.id === ctx.itemId);
      if (taskEditable(item)) return taskContextBar() + firstEventSetup(item);
    }
    if (state.cameraTaskContext) return taskContextBar() + content;
    return previousModuleWorkspace(content);
  };

  function homeList(tasks, items, worker) {
    const statuses = new Map(tasks.map(task => [task.id, batchStatus(task)]));
    const counts = new Map();
    for (const status of statuses.values()) counts.set(status, (counts.get(status) || 0) + 1);
    const filters = ['全部任务', '待整改', '待提交', '治理中', '已提交'];
    if (counts.has('待分派')) filters.push('待分派');
    const selected = filters.includes(taskState.homeStatus) ? taskState.homeStatus : '全部任务';
    const visible = tasks.filter(task => selected === '全部任务' || statuses.get(task.id) === selected);
    if (worker) visible.sort((a, b) => filters.indexOf(statuses.get(a.id)) - filters.indexOf(statuses.get(b.id)));
    const pendingAudit = new Set(items.filter(needsAudit).map(item => item.batchId)).size;
    return `<section class="box"><div class="gt-home-toolbar"><div class="gt-home-filters" role="group" aria-label="按任务状态筛选">${filters.map(label => `<button type="button" data-task-action="home-filter" data-id="${label}" aria-pressed="${selected === label}">${label} <b>${label === '全部任务' ? tasks.length : counts.get(label) || 0}</b></button>`).join('')}</div>${!worker && pendingAudit ? `<button class="button small ghost" data-task-action="tab" data-id="quality">可抽查任务 ${pendingAudit} 项</button>` : ''}</div>${visible.length ? taskList(visible, items, worker) : '<div class="empty">当前范围没有符合条件的任务。</div>'}</section>`;
  }
  function needsAudit(item) {
    return item?.statusCode === 'complete' && batchFor(item)?.submittedAt && item.sealedVersion && item.sealedVersion === item.currentSubmission?.version && (item.lastAuditedVersion || 0) < item.currentSubmission.version;
  }
  function statusTag(item) { return `<span class="status ${['rework', 'reworking'].includes(item.statusCode) ? 'warn' : item.statusCode === 'complete' ? 'success' : item.statusCode === 'team' ? 'neutral' : ''}">${esc(taskStageStatus(item))}</span>`; }
  function cameraSteps(batchId, cameraId) {
    const batch = center().batches.find(entry => entry.id === batchId);
    const matches = entry => entry.batchId === batchId && entry.cameraId === cameraId;
    const items = center().items.filter(matches), plans = center().plans.filter(matches);
    const states = { pending: 'todo', team: 'todo', active: 'doing', complete: 'done', rework: 'rework', reworking: 'rework', skipped: 'skipped' };
    return Object.keys(STAGES).filter(stage => batch?.stages.includes(stage)).map((stage, offset) => {
      const item = items.find(entry => entry.stage === stage);
      const plan = plans.find(entry => entry.stage === stage);
      const state = item ? states[item.statusCode] : plan?.status === '不适用' ? 'skipped' : 'waiting';
      const canOpen = !!item && taskEditable(item);
      return { stage, index: offset + 1, label: STAGES[stage].label, item, state, canOpen, reason: item?.skipReason || plan?.reason || '' };
    });
  }
  function stepStrip(steps, current) {
    const buttons = steps.map(step => {
      const active = step.stage === current;
      const caption = step.state === 'skipped' ? '不适用' : step.item?.status || '待前置';
      const title = step.state === 'waiting' ? '完成基础信息治理后生成' : step.reason || caption;
      const action = step.canOpen && !active ? `data-task-action="open" data-id="${esc(step.item.id)}"` : 'aria-disabled="true"';
      const marker = step.state === 'done' ? '✓' : step.index;
      return `<li data-state="${step.state}"><button type="button" ${action} aria-current="${active ? 'step' : 'false'}" title="${esc(title)}"><b aria-hidden="true">${marker}</b><span>${step.label}<small>${active ? '当前步骤' : esc(caption)}</small></span></button></li>`;
    });
    return `<ol class="gt-operation-flow" aria-label="相机任务步骤">${buttons.join('')}</ol>`;
  }
  function cameraTasks(items) {
    const cameras = new Map();
    for (const item of items) {
      const key = JSON.stringify([item.batchId, item.cameraId]);
      if (!cameras.has(key)) cameras.set(key, { item, steps: cameraSteps(item.batchId, item.cameraId) });
    }
    return [...cameras.values()].filter(({ item, steps }) => {
      const query = taskState.search.toLowerCase();
      return [currentCameraName(item), item.cameraId, item.batchName].some(value => String(value).toLowerCase().includes(query))

        && steps.some(step => (taskState.stage === 'all' || step.stage === taskState.stage)
          && (taskState.filter === 'all' || taskState.filter === (step.item?.statusCode || step.state)));
    });
  }
  function cameraCard({item, steps}) {
    const available = steps.filter(step => step.canOpen);
    const next = available.find(step => step.state === 'rework') || available.find(step => step.state !== 'done' && step.stage === taskState.stage) || available.find(step => step.state !== 'done') || available[0];
    const verb = next?.state === 'rework' ? '整改' : next?.state === 'doing' ? '继续' : next?.state === 'done' ? '编辑' : '开始';
    const action = next ? `<button class="button small ${next.state === 'done' ? 'ghost' : 'primary'}" data-task-action="open" data-id="${esc(next.item.id)}" aria-label="${verb}第 ${next.index} 步：${next.label}">${verb === '编辑' ? '继续编辑' : verb + '处理'}</button>` : '';
    const done = steps.filter(step => step.state === 'done').length;
    const applicable = steps.filter(step => step.state !== 'skipped').length;
    const camera = cameraById(item.cameraId, item.projectId);
    return `<article class="gt-camera-task">
      <div class="gt-camera-identity"><img loading="lazy" src="${sceneImageSource(camera ? cameraFrameKind(camera) : 'camera')}" alt="">
        <div><h3>${esc(currentCameraName(item))}</h3><small>${esc(item.cameraId)} · ${esc(item.projectName)}</small></div></div>

      <div class="gt-camera-process">${cameraReturnNote(steps)}${heldBy(batchFor(item), item.cameraId).map(link => `<small>等待「${esc(center().batches.find(task => task.id === link.taskId)?.name)}」提交后继续</small>`).join('')}${stepStrip(steps)}<small>已完成 ${done} / ${applicable} 步</small>${steps.filter(step => step.state === 'skipped').map(step => `<small class="gt-skip-reason">${esc(step.label)}不适用 · ${esc(step.reason || '不符合本阶段处理条件')}</small>`).join('')}</div>
      <div class="gt-camera-controls"><button class="button small ghost" data-task-action="detail" data-id="${esc(item.id)}">详情</button>${action}</div>
    </article>`;
  }
  function tabsForRole(kind) {
    const items = kind === 'manager' ? [['overview', '项目看板'], ['batches', '任务列表'], ['people', '人员进度'], ['quality', '质量抽查']]
      : [['mine', '我的任务'], ['rework', '整改任务']];
    return `<div class="tabs gt-tabs" role="tablist">${items.map(([id, label]) => `<button class="tab ${taskState.tab === id ? 'on' : ''}" role="tab" aria-selected="${taskState.tab === id}" data-task-action="tab" data-id="${id}">${label}</button>`).join('')}</div>`;
  }
  function taskList(batches, items, worker = false) {
    const personnel = taskState.tab === 'people';
    if (!batches.length) return '<div class="empty">当前范围没有治理任务。</div>';
    const itemsByTask = new Map();
    for (const item of items) {
      if (!itemsByTask.has(item.batchId)) itemsByTask.set(item.batchId, []);
      itemsByTask.get(item.batchId).push(item);
    }
    return table(['任务名称 / 项目', ...(personnel || worker ? [] : ['治理人员']), '已完成 / 总相机', ...(personnel ? ['治理步骤'] : []), '任务状态', '操作'], batches.map(batch => {
      const rows = itemsByTask.get(batch.id) || [];
      const cameras = new Map();
      for (const row of rows) cameras.set(row.cameraId, (cameras.get(row.cameraId) ?? true) && ['complete', 'skipped'].includes(row.statusCode));
      for (const plan of plansFor(batch.id)) {
        if (plan.status === '待基础信息治理' && cameras.has(plan.cameraId)) cameras.set(plan.cameraId, false);
      }
      const owner = batch.assignee || rows[0]?.assignee || '待指定';
      const status = batchStatus(batch);
      const statusClass = status === '已提交' ? 'success' : ['待整改','待提交','受阻'].includes(status) ? 'warn' : 'neutral';
      return [`<strong>${esc(batch.name)}</strong><small>${esc(batch.projectName)}</small>`,
        ...(personnel || worker ? [] : [esc(owner)]), `${[...cameras.values()].filter(Boolean).length} / ${cameras.size} 台`, ...(personnel ? [esc(batch.stages.map(stage => STAGES[stage].label).join('、'))] : []),
        `<span class="status ${statusClass}">${esc(status)}</span>`,
        `<div class="gt-row-actions"><button class="button small ghost" data-task-action="batch-detail" data-id="${esc(batch.id)}">${personnel ? '查看相机' : '查看任务'}</button>${worker || batch.submittedAt ? '' : `<button class="button small ghost" data-task-action="change-owner" data-id="${esc(batch.id)}">更换治理人</button>`}</div>`];
    }), '当前没有任务。');
  }
  function taskWorkspace(batch, items, worker) {
    const target = cameraTasks(items);
    const ready = worker && taskReady(batch), status = batchStatus(batch);
    const returned = items.filter(row => row.issue?.auditId);
    const returnSummary = returned.length ? (returned.some(row => center().audits.find(a => a.id === row.issue.auditId)?.returnScope === 'package') ? ' · 整项退回' : ' · 退回 ' + new Set(returned.map(row => row.cameraId)).size + ' 台') : '';
    const cameraCount = new Set(items.map(item => item.cameraId)).size;
    return `<section class="box gt-batch-tasks" tabindex="-1"><div class="box-title"><div><h2>${esc(batch.name)}</h2><p>${taskState.tab === 'people' ? esc(batch.assignee) + ' · ' : ''}${esc(batch.projectName)} · ${esc(status)}${returnSummary}</p></div><div class="gt-detail-actions"><button class="button small ghost" data-task-action="batch-clear">${taskState.tab === 'people' ? '返回人员任务' : '返回任务列表'}</button>${ready ? `<strong class="status success">${cameraCount} / ${cameraCount} 台已完成</strong>` : ''}${worker && status !== '已提交' ? `<button class="button small primary" data-task-action="submit-task" data-id="${esc(batch.id)}" ${ready ? '' : 'disabled title="所有相机完成可操作步骤后可提交"'}>提交任务</button>` : ''}</div></div>
      <div class="toolbar"><div class="gt-filter-group"><label>阶段<select data-task-stage><option value="all">全部阶段</option>${Object.entries(STAGES).map(([id, stage]) => `<option value="${id}" ${taskState.stage === id ? 'selected' : ''}>${stage.label}</option>`).join('')}</select></label><label>状态<select data-task-filter><option value="all">全部状态</option>${Object.entries({...labels, waiting:'待前置', skipped:'不适用'}).filter(([id])=>id !== 'team').map(([id,label])=>`<option value="${id}" ${taskState.filter===id?'selected':''}>${label}</option>`).join('')}</select></label><form class="search" data-task-search>${icon('search')}<input name="q" value="${esc(taskState.search)}" placeholder="搜索相机名称或编号"><button class="visually-hidden" type="submit">搜索</button></form></div><span class="muted">${target.length} 台相机</span></div>
      ${target.map(cameraCard).join('') || '<div class="empty">没有符合条件的相机。</div>'}</section>`;
  }
  function peopleProgress(items) {
    const tasks = scopedBatches();
    const assigned = tasks.filter(task => !taskState.peopleOwner || task.assigneeId === taskState.peopleOwner);
    const selected = assigned.find(task => task.id === taskState.batchId);
    if (selected) return taskWorkspace(selected, items.filter(item => item.batchId === selected.id), false);
    const chooser = `<label>治理人员<select data-people-owner><option value="">全部人员</option>${eligibleOwners(taskState.projectId).map(person => `<option value="${esc(person.id)}" ${taskState.peopleOwner === person.id ? 'selected' : ''}>${esc(person.name)}</option>`).join('')}</select></label>`;
    const groups = new Map();
    for (const task of assigned) {
      if (!groups.has(task.assigneeId)) groups.set(task.assigneeId, []);
      groups.get(task.assigneeId).push(task);
    }
    const groupRows = [...groups.values()].map(owned => `<section class="gt-owner-tasks"><div class="gt-owner-heading"><strong>${esc(owned[0].assignee || '待指定')}</strong><small>${owned.length} 项任务</small></div>${taskList(owned, items)}</section>`).join('');
    return `<section class="box"><div class="box-title"><h2>人员任务进度</h2><div class="gt-filter-group">${chooser}</div></div>${groupRows || '<div class="empty">当前范围内没有治理任务。</div>'}</section>`;
  }
  function reviewState(step) {
    const item = step.item;
    if (step.state === 'skipped') return ['不适用', 'neutral'];
    if (step.state === 'rework') return ['已退回', 'warn'];
    if (needsAudit(item)) return ['可抽查', 'info'];
    if (item?.sealedVersion && item.sealedVersion === item.currentSubmission?.version
      && item.audits?.some(audit => audit.submissionVersion === item.sealedVersion && audit.result === '通过')) return ['已通过', 'success'];
    return ['待提交', 'neutral'];
  }
  function qualityPanel(items) {
    const pool = new Set(items.filter(needsAudit).map(item => item.batchId));
    const batches = scopedBatches().filter(task => task.submittedAt && (!taskState.pendingAuditOnly || pool.has(task.id) || task.id === taskState.auditTask) && (!taskState.auditPerson || task.assigneeId === taskState.auditPerson));
    const batch = batches.find(task => task.id === taskState.auditTask);
    const option = (id, name, value) => `<option value="${esc(id)}" ${value === id ? 'selected' : ''}>${esc(name)}</option>`;
    const people = eligibleOwners(taskState.projectId).map(p => option(p.id, p.name, taskState.auditPerson)).join('');
    const tasks = batches.map(t => option(t.id, t.name, batch?.id)).join('');
    const filters = `<div class="toolbar"><div class="gt-filter-group">${taskState.pendingAuditOnly ? '<button class="button small ghost" data-task-action="audit-all">待抽查任务 · 查看全部</button>' : ''}<label>治理人员<select data-audit-person><option value="">全部人员</option>${people}</select></label><label>治理任务<select data-audit-task><option value="">选择任务</option>${tasks}</select></label></div></div>`;
    let content;
    if (!batches.length) {
      content = '<div class="empty">' + (taskState.pendingAuditOnly ? '当前范围没有待抽查的任务。' : '当前范围没有已提交的任务。') + '</div>';
    } else if (!batch) {
      content = taskState.auditPerson || taskState.pendingAuditOnly ? table(['任务名称','项目','状态','操作'], batches.map(t => [
        esc(t.name), esc(t.projectName), esc(batchStatus(t)), `<button class="button small ghost" data-task-action="audit-scope" data-id="${esc(t.id)}">查看相机</button>`
      ]), '该治理人员在当前项目范围内没有任务。') : '<div class="empty">选择治理人员或已提交的任务，查看相机并抽查。</div>';
    } else {
      const taskItems = items.filter(i => i.batchId === batch.id);
      const cams = new Map(taskItems.map(i => [i.cameraId, currentCameraName(i)]));
      const rows = [...cams].map(([id, name]) => {
        const steps = cameraSteps(batch.id, id);
        const eligible = steps.filter(step => needsAudit(step.item));
        const states = steps.map(step => {
          const [label, tone] = reviewState(step);
          return `<div><small>${esc(step.label)}</small><span class="status ${tone}">${label}</span></div>`;
        }).join('');
        const actions = eligible.map(step => `<button class="button small ghost" data-task-action="audit" data-id="${esc(step.item.id)}">抽查${esc(step.label)}</button>`).join('');
        return [`<strong>${esc(name)}</strong><small>${esc(id)}</small>`, esc(batch.assignee), states, actions || '—'];
      });
      content = table(['相机 / 编号','治理人员','各阶段抽查状态','操作'], rows, '该任务暂时没有相机。');
    }
    const history = batch ? scopedAudits().filter(a => a.batchId === batch.id) : [];
    return `<section class="box"><div class="box-title"><h2>质量抽查</h2></div>${filters}${content}</section>${batch ? '<section class="box gt-audit-history"><div class="box-title"><h2>本任务抽查记录</h2></div>'+auditTable(history)+'</section>' : ''}`;
  }
  function auditTable(audits) {
    return table(['相机 / 阶段', '执行人', '提交版本', '抽查人', '结论', '问题 / 时间'], audits.map(audit => [`<strong>${esc(audit.cameraName)}</strong><small>${esc(STAGES[audit.stage]?.label || audit.stageName)}</small>${evidenceDetails(audit.stage, audit.submission)}`, esc(audit.executor), `v${audit.submissionVersion}`, esc(audit.auditor), `${badge(audit.result)}${audit.returnScope === 'package' ? `<small>整个任务 · ${(audit.affectedItemIds || []).length} 个步骤</small>` : ''}`, `<span>${esc(audit.issue || '—')}</span><small>${esc(audit.time)}</small>`]), '尚无抽查记录。');
  }
  function detailPanel() {
    const item = scopedItems().find(entry => entry.id === taskState.selectedId);
    if (!item || (taskRoleKind() === 'worker' && item.assigneeId !== personIdForRole())) return '';
    const logs = center().logs.filter(entry => entry.itemId === item.id);
    const snapshot = item.currentSubmission?.snapshot;
    const stages = stepStrip(cameraSteps(item.batchId, item.cameraId), item.stage);
    return `<section class="box gt-detail" tabindex="-1" aria-label="任务详情"><div class="box-title"><div><h2>${esc(currentCameraName(item))} · ${esc(STAGES[item.stage]?.label || item.stageName)}</h2><p>${esc(item.batchName)} · ${esc(item.cameraId)}</p></div><div class="gt-detail-actions">${statusTag(item)}<button class="button small" data-task-action="close-detail">收起详情</button></div></div><div class="detail-content"><div class="gt-detail-facts"><div><span>执行人</span><strong>${esc(item.assignee || '待分派')}</strong></div><div><span>最近保存</span><strong>${esc(item.currentSubmission?.time || '—')}</strong></div><div><span>成果版本</span><strong>${item.currentSubmission ? `v${item.currentSubmission.version}` : '—'}</strong></div><div><span>抽查状态</span><strong>${esc(needsAudit(item) ? '可抽查' : item.currentSubmission && item.lastAuditedVersion === item.currentSubmission.version ? item.audits.at(-1)?.result || '已抽查' : '尚未进入抽查')}</strong></div></div><div class="gt-task-flow"><h3 class="gt-subtitle">本任务步骤</h3>${stages}</div>${snapshot ? evidenceDetails(item.stage,item.currentSubmission) : '<p>尚未保存业务成果。</p>'}${item.issue ? `<div class="note ${item.statusCode === 'blocked' ? 'warn' : ''}"><strong>${esc(item.issue.title || '质量问题')}</strong><p>${esc(item.issue.description || '')}</p><small>${esc(item.issue.reporter || '')} · ${esc(item.issue.time || '')}</small></div>` : ''}<h3 class="gt-subtitle">操作记录</h3><div class="timeline">${logs.length ? logs.slice(0, 8).map(entry => `<div class="timeline-item"><strong>${esc(entry.action)}</strong><span> · ${esc(entry.actor)}</span><small>${esc(entry.time)}${entry.detail ? ` · ${esc(entry.detail)}` : ''}</small></div>`).join('') : '<p class="muted">暂无操作记录。</p>'}</div></div></section>`;
  }
  function projectDashboard(items) {
    const tasks = scopedBatches();
    const statuses = tasks.map(batchStatus);
    const eligible = new Set(items.filter(needsAudit).map(item => item.batchId));
    const cameras = new Set(items.map(item => item.cameraId));
    const owners = new Set(tasks.map(task => task.assigneeId).filter(Boolean));
    const totals = ['全部任务', '治理中', '待整改', '待提交', '已提交'];
    if (statuses.includes('待分派')) totals.push('待分派');
    const metrics = totals.map(label => {
      const count = label === '全部任务' ? tasks.length : statuses.filter(status => status === label).length;
      return `<button type="button" data-task-action="dashboard-status" data-id="${label}"><span>${label}</span><strong>${count}<small>项</small></strong></button>`;
    }).join('');
    const waiting = center().plans.filter(plan => plan.projectId === taskState.projectId && plan.status === '待基础信息治理');
    const rows = Object.entries(STAGES).map(([stage, config]) => {
      const applicable = new Set();
      const unfinished = new Set();
      for (const item of items) {
        if (item.stage !== stage || item.statusCode === 'skipped') continue;
        applicable.add(item.cameraId);
        if (item.statusCode !== 'complete') unfinished.add(item.cameraId);
      }
      for (const plan of waiting) {
        if (plan.stage !== stage) continue;
        applicable.add(plan.cameraId);
        unfinished.add(plan.cameraId);
      }
      const total = applicable.size, done = total - unfinished.size;
      return `<div class="gt-board-stage"><span>${config.label}</span><progress value="${done}" max="${total || 1}" aria-label="${config.label}" aria-valuetext="${total} 台适用相机，已完成 ${done} 台"></progress><b>${done} / ${total} 台</b></div>`;
    }).join('');
    return `<section class="box gt-project-board"><div class="box-title"><h2>项目任务概况</h2><span class="muted">覆盖 ${cameras.size} 台相机</span></div><div class="gt-board-metrics">${metrics}</div></section>
      <div class="gt-board-columns"><section class="box"><div class="box-title"><h2>各治理环节的相机完成情况</h2><span class="muted">已完成相机 / 适用相机</span></div><div class="gt-board-body">${rows}</div></section>
      <section class="box"><div class="box-title"><h2>人员与抽查</h2></div><div class="gt-board-body"><div class="gt-board-link"><span>已承接任务的治理人</span><b>${owners.size} 人</b><button class="button small ghost" data-task-action="tab" data-id="people">查看人员进度</button></div><div class="gt-board-link"><span>有待抽查成果的任务</span><b>${eligible.size} 项</b><button class="button small ghost" data-task-action="audit-pool" ${eligible.size ? '' : 'disabled'}>进入抽查</button></div></div></section></div>`;
  }
  function managerContent(items) {
    if (taskState.tab === 'overview') return projectDashboard(items);
    if (taskState.tab === 'batches') {
      const batch = scopedBatches().find(entry => entry.id === taskState.batchId);
      if (batch) return taskWorkspace(batch, items.filter(item => item.batchId === batch.id), false);
      return homeList(scopedBatches(), items, false);
    }
    if (taskState.tab === 'people') return peopleProgress(items);
    return qualityPanel(items);
  }
  function renderContent() {
    if (taskState.projectId !== 'all' && !taskProjects().some(project => project.id === taskState.projectId)) taskState.projectId = 'all';
    const kind = taskRoleKind();
    if (kind === 'manager' && taskState.projectId === 'all') {
      const projects = taskProjects();
      const last = localStorage.getItem('gt-project-' + store.session.role);
      taskState.projectId = projects.find(project => project.id === last)?.id || currentProject()?.id || projects[0]?.id || '';
    }
    const items = scopedItems().filter(item => kind !== 'worker' || item.assigneeId === personIdForRole());
    const allowedTabs = kind === 'manager' ? ['overview', 'batches', 'people', 'quality'] : ['mine', 'rework'];
    if (!allowedTabs.includes(taskState.tab)) taskState.tab = allowedTabs[0];
    const titles = { manager: '治理任务总览', worker: '相机任务工作台' };
    const projectOptions = taskProjects().map(project => `<option value="${esc(project.id)}" ${taskState.projectId === project.id ? 'selected' : ''}>${esc(project.name)}</option>`).join('');
    let content = `<header class="gt-workspace-head"><h1>${titles[kind]}</h1><div class="gt-workspace-actions"><label>当前项目<select data-task-project>${kind === 'worker' ? '<option value="all">全部授权项目</option>' : ''}${projectOptions}</select></label>${kind === 'manager' ? `<button class="button primary gt-global-create-batch" data-task-action="new-batch">${icon('plus')} 新建任务</button>` : ''}</div></header>`;
    content += tabsForRole(kind);
    if (kind === 'manager') content += managerContent(items);
    else {
      const owned = new Set(items.map(item => item.batchId));
      const reworkTasks = new Set(scopedAudits().filter(audit => audit.result === '不合格').map(audit => audit.batchId));
      const batches = scopedBatches().filter(batch => owned.has(batch.id) && (taskState.tab !== 'rework' || (!batch.submittedAt && reworkTasks.has(batch.id))));
      const selected = batches.find(batch => batch.id === taskState.batchId);
      content += selected
        ? taskWorkspace(selected, items.filter(item => item.batchId === selected.id), true)
        : taskState.tab === 'mine' ? homeList(batches, items, true) : `<section class="box"><div class="box-title"><h2>${taskState.tab === 'rework' ? '整改任务列表' : '任务列表'}</h2><span class="muted">${batches.length} 项任务</span></div>${taskList(batches, items, true)}</section>`;
    }
    content += detailPanel();
    return content;
  }
  function linkExampleCameras() {
    store.cities.hz.cameras.forEach((camera,index) => {
      if (!camera.governanceExampleProject) return;
      const project = PROJECTS.find(p => p.id === camera.governanceExampleProject);
      if (project && !project.cameraIndexes.includes(index)) project.cameraIndexes.push(index);
    });
  }
  let loadingExamples = false;
  function loadExamples() {
    if (loadingExamples || center().examplesV1 || !taskProject('hz-public')) return;
    loadingExamples = true;
    writeTask('', () => {
      if (!center().examplesV1) {
        const before = copy(store);
        try {
          addGovernanceExamples(store, PROJECTS, PEOPLE);
          if (!persist()) throw new Error('示例未保存，请刷新重试');
        } catch (error) { Object.assign(store,before); throw error; }
      }
      linkExampleCameras();
      render();
    }).finally(() => { loadingExamples = false; });
  }
  linkExampleCameras();
  function renderTaskCenter() {
    loadExamples();
    document.getElementById('app').innerHTML = shell(`<div class="gt-page">${renderContent()}</div>`);
    document.title = `${MODULES.cameraTasks.name} · SeeTime`;
  }
  const previousSignIn = signIn;
  signIn = function (id) {
    if (id !== store.session.role && ROLES[id]) {
      Object.assign(taskState, { auditPerson: '', auditTask: '', homeStatus: '全部任务', tab: 'overview', selectedId: '', batchId: '', stage: 'all', filter: 'all', search: '', projectId: 'all', wizard: null });
      state.cameraTaskContext = null;
      state.detail = null;
    }
    previousSignIn(id);
  };
  const previousRender = render;
  render = function () {
    if (state.route === 'cameraTasks' && can('cameraTasks')) { renderTaskCenter(); return; }
    previousRender();
  };

  function wizardFilterCameras(wizard) {
    if (!wizard.projectId) return [];
    let cameras = taskCameras(wizard.projectId);
    const filter = wizard.filter;
    if (filter.issue === 'review') cameras = cameras.filter(isReviewCamera);
    if (filter.issue === 'rotate' || filter.issue === 'cross') cameras = cameras.filter(cam => cameraIssues(cam).includes(filter.issue === 'rotate' ? '转动待核验' : '串流待核验'));
    if (filter.query) cameras = cameras.filter(cam => `${cam.name} ${cam.id}`.toLowerCase().includes(filter.query.toLowerCase()));
    if (filter.district !== 'all') cameras = cameras.filter(cam => cam.district === filter.district);
    if (filter.street !== 'all') cameras = cameras.filter(cam => cameraStreet(cam) === filter.street);
    if (filter.source !== 'all') cameras = cameras.filter(cam => cam.source === filter.source);
    if (filter.batch !== 'all') cameras = cameras.filter(cam => cam.sourceBatch === filter.batch);
    if (filter.runtime !== 'all') cameras = cameras.filter(cam => filter.runtime === 'normal' ? cam.runtimeState === '正常' : filter.runtime === 'error' ? cam.runtimeState === '异常' : cam.runtimeState === '未启动');
    if (filter.aiBase !== 'all') cameras = cameras.filter(cam => (aiDone(cam, 'base') ? 'done' : (cam.aiGovernanceStatus || cam.aiBaseStatus) ? 'todo' : 'unknown') === filter.aiBase);
    if (filter.aiPoi !== 'all') cameras = cameras.filter(cam => (aiDone(cam, 'poi') ? 'done' : (cam.aiPoiMountStatus || cam.aiMountStatus) ? 'todo' : 'unknown') === filter.aiPoi);
    if (filter.aiEvent !== 'all') cameras = cameras.filter(cam => (aiDone(cam, 'event') ? 'done' : (cam.aiEventConfigStatus || cam.aiEventStatus) ? 'todo' : 'unknown') === filter.aiEvent);
    if (filter.ids?.length) cameras = cameras.filter(cam => filter.ids.includes(cam.id));
    return cameras;
  }
  function selectOptions(values, selected, label) { return `<label>${label}<select data-task-filter-key="${label}">${values.map(([id, name]) => `<option value="${esc(id)}" ${selected === id ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label>`; }
  function aiOption(value) { return [['all', '全部'], ['done', 'AI 已完成'], ['todo', '待处理'], ['unknown', '未提供']].map(([id, label]) => `<option value="${id}" ${value === id ? 'selected' : ''}>${label}</option>`).join(''); }
  function wizardSummary(wizard) {
    const ids = new Set(wizard.cameraIds);
    const cameras = taskCameras(wizard.projectId).filter(cam => ids.has(cam.id));
    const occupied = occupiedStages(wizard.projectId);
    const evaluated = cameras.flatMap(cam => wizard.stages.map(stage => ({ cam, stage, ...eligibility(cam, stage, wizard.stages, '', occupied) })));
    return { cameras, immediate: evaluated.filter(entry => entry.ok && !entry.future), future: evaluated.filter(entry => entry.ok && entry.future), invalid: evaluated.filter(entry => !entry.ok) };
  }
  function allocationPreviewMarkup(wizard, summary) {
    const rows = allocationPlan(wizard, summary);
    const assigned = rows.filter(person => person.added);
    const ready = new Map();
    for (const batch of center().batches) {
      if (taskReady(batch)) ready.set(batch.assigneeId, (ready.get(batch.assigneeId) || 0) + 1);
    }
    return `<section class="gt-allocation-preview"><div class="gt-preview-head"><strong>分配预览</strong><span>将生成 ${assigned.length} 个任务 · 每个任务由一人负责</span></div><div class="gt-preview-table-wrap"><table><thead><tr><th>治理人员</th><th>当前待办理</th><th>待提交任务</th><th>本次分配</th><th>其中转动 / 串流</th></tr></thead><tbody>${rows.map(person => `<tr><th>${esc(person.name)}</th><td>${person.pending} 台</td><td>${ready.get(person.id) || 0} 项</td><td>${person.added} 台</td><td>${person.review} 台</td></tr>`).join('') || '<tr><td colspan="5">请先选择治理人员</td></tr>'}</tbody></table></div></section>`;
  }
  function idMatchFeedback(wizard, cameras) {
    if (!wizard.filter.ids.length) return '';
    const matched = new Set(cameras.map(cam => cam.id));
    const missing = wizard.filter.ids.filter(id => !matched.has(id));
    return `<p>输入 ${wizard.filter.ids.length} 个编号，匹配 ${matched.size} 台，未匹配 ${missing.length} 个</p>${missing.length ? `<details><summary>查看未匹配编号</summary><p style="overflow-wrap:anywhere">${esc(missing.join('、'))}</p></details>` : ''}`;
  }
  function scopeNextLabel(wizard, cameras) {
    return wizard.filter.ids.length > cameras.length && cameras.length ? `仅使用已匹配的 ${cameras.length} 台继续` : '下一步：核对治理环节';
  }
  function exclusionResults(entries, query) {
    const term = query.trim().toLowerCase();
    const matches = entries.filter(({ cam }) => !term || (cam.id + ' ' + cam.name).toLowerCase().includes(term));
    if (!matches.length) return '没有匹配的排除记录';
    return `<ul>${matches.slice(0, 10).map(({cam, stage, reason}) =>
      `<li><strong>${esc(cam.name)}</strong> · ${esc(cam.id)} · ${STAGES[stage].label}：${esc(reason)}</li>`).join('')}</ul>` +
      (matches.length > 10 ? `<small>显示前 10 条，共 ${matches.length} 条。可按编号定位相机。</small>` : '');
  }
  function wizardBody() {
    const wizard = taskState.wizard;
    const cameras = wizardFilterCameras(wizard);
    const summary = wizardSummary(wizard);
    let content;
    if (wizard.step === 1) {
      const projects = taskProjects().map(project => `<option value="${esc(project.id)}" ${wizard.projectId === project.id ? 'selected' : ''}>${esc(project.name)}</option>`).join('');
      content = `<div class="gt-wizard-project"><label>所属项目<select data-task-wizard-project><option value="" disabled ${wizard.projectId ? '' : 'selected'}>请选择项目</option>${projects}</select></label></div>
        <div class="gt-wizard-filters gt-main-filters"><label>相机名称或编号<input data-task-wizard-query value="${esc(wizard.filter.query)}" placeholder="筛选相机范围"></label>
        ${selectOptions([['all','全部区县'], ...taskInfo(wizard.projectId).districts.map(d => [d,d])], wizard.filter.district, '区县')}
        ${selectOptions([['all','全部相机'],['review','转动或串流'],['rotate','转动待核验'],['cross','串流待核验']],wizard.filter.issue,'核验类型')}</div>
        <details class="gt-extra-filters" ${wizard.filtersExpanded ? 'open' : ''}><summary>更多筛选与编号导入</summary><div class="gt-wizard-filters">
        ${selectOptions([['all','全部街道'],...[...new Set(taskCameras(wizard.projectId).map(cam=>cameraStreet(cam)))].map(v=>[v,v])],wizard.filter.street,'街道')}
        ${selectOptions([['all','全部来源'],...[...new Set(taskCameras(wizard.projectId).map(cam=>cam.source))].map(v=>[v,v])],wizard.filter.source,'接入来源')}
        ${selectOptions([['all','全部来源批次'],...[...new Set(taskCameras(wizard.projectId).map(cam=>cam.sourceBatch))].map(v=>[v,v])],wizard.filter.batch,'来源批次')}
        ${selectOptions([['all','全部状态'],['normal','正常'],['error','异常'],['not-started','未启动']],wizard.filter.runtime,'运行状态')}</div>
        <div class="gt-ai-filters">${[['aiBase','AI 基础治理'],['aiPoi','AI POI 挂载'],['aiEvent','AI 事件配置']].map(([key,label])=>`<label>${label}<select data-task-ai-filter="${key}">${aiOption(wizard.filter[key])}</select></label>`).join('')}</div>
        <div class="gt-id-import"><label>相机编号清单<textarea data-task-id-scope placeholder="按编号筛选，可用空格、逗号或换行分隔">${esc(wizard.filter.idText)}</textarea></label><div data-task-id-feedback aria-live="polite">${idMatchFeedback(wizard, cameras)}</div></div></details>
        <div class="gt-select-tools"><span aria-live="polite">本次任务范围：<b data-task-match-count>${cameras.length} 台</b>相机，其中转动或串流 <b data-task-review-count>${cameras.filter(isReviewCamera).length} 台</b></span></div>`;
    } else if (wizard.step === 2) {
      const reasons = new Map();
      for (const entry of summary.invalid) {
        const key = STAGES[entry.stage].label + ' · ' + entry.reason;
        reasons.set(key, (reasons.get(key) || 0) + 1);
      }
      const stageRows = Object.entries(STAGES).map(([id, stage]) => [esc(stage.label), ...[summary.immediate, summary.future, summary.invalid].map(entries => entries.filter(entry => entry.stage === id).length + ' 台')]);
      content = table(['治理环节','可办理','待基础治理','排除'], stageRows) + `
        <section class="gt-exclusion"><div><strong>核对结果</strong><span>本次涉及 ${summary.cameras.length} 台相机</span></div>
        ${reasons.size ? `<ul>${[...reasons].map(([reason,count])=>`<li>${esc(reason)}：${count} 台</li>`).join('')}</ul><details class="gt-exception-lookup"><summary>查看排除明细</summary><input type="search" data-exclusion-query aria-label="查找排除的相机" placeholder="按相机名称或编号查找"><div data-exclusion-results aria-live="polite">${exclusionResults(summary.invalid,'')}</div></details><label class="gt-ack"><input type="checkbox" data-task-ack ${wizard.acknowledged?'checked':''}>已核对排除原因</label>` : ''}</section>`;
    } else {
      content = `<div class="gt-form-grid"><label>任务名称<input data-task-batch-name maxlength="60" value="${esc(wizard.name)}" placeholder="可选，默认自动命名"></label>
        <label>分配策略<select data-task-wiz-setting="distribution"><option value="balance" ${wizard.distribution==='balance'?'selected':''}>按当前待办量平衡</option><option value="even" ${wizard.distribution==='even'?'selected':''}>普通相机均分</option></select></label></div>
        <fieldset class="gt-people-picker"><legend>治理人员</legend>${eligibleOwners(wizard.projectId).map(person=>`<label><input type="checkbox" data-task-person="${person.id}" ${wizard.people.includes(person.id)?'checked':''}>${esc(person.name)}</label>`).join('') || '当前项目没有可分配的治理人。'}</fieldset>
        <p class="gt-allocation-note">转动或串流相机按台去重，优先分给待办相机较少的治理人员。</p>
        ${allocationPreviewMarkup(wizard,summary)}`;
    }
    return `<div class="modal-wrap" data-backdrop="true"><section class="modal gt-wizard" role="dialog" aria-modal="true" aria-label="新建治理任务"><header class="modal-head"><h2>新建治理任务</h2><button type="button" class="close-button" data-task-action="close-wizard" aria-label="关闭">${icon('close')}</button></header>
      <div class="gt-wizard-steps">${['选择相机范围','核对治理环节','分配策略'].map((label,index)=>`<span aria-current="${wizard.step===index+1?'step':'false'}" class="${wizard.step===index+1?'active':wizard.step>index+1?'complete':''}"><i>${wizard.step>index+1?'✓':index+1}</i>${label}</span>`).join('')}</div>
      <div class="modal-body">${content}<div class="form-error" data-task-error role="alert" hidden></div></div>
      <footer class="modal-footer"><small aria-live="polite" data-wizard-selection>${wizard.step === 1 ? '' : '任务范围：' + summary.cameras.length + ' 台相机 · ' + wizard.stages.length + ' 个阶段'}</small>${wizard.step>1?'<button type="button" class="button ghost" data-task-action="wizard-back">上一步</button>':''}${wizard.step<3?`<button type="button" class="button primary" data-task-action="wizard-next" ${wizard.step === 1 && !cameras.length ? 'disabled' : ''}>${wizard.step === 1 ? scopeNextLabel(wizard, cameras) : '下一步'}</button>`:'<button type="button" class="button primary" data-task-action="wizard-publish" '+(!eligibleOwners(wizard.projectId).length?'disabled':'')+'>创建并分配</button>'}</footer></section></div>`;
  }
  function openWizard(step = 1) {
    if (!taskState.wizard) taskState.wizard = { step: 1, projectId: taskState.projectId === 'all' ? '' : taskState.projectId, cameraIds: [], stages: Object.keys(STAGES), name: '', acknowledged: false, people: eligibleOwners(taskState.projectId).map(person => person.id), distribution: 'balance', filter: { issue: 'all', query: '', district: 'all', street: 'all', source: 'all', batch: 'all', runtime: 'all', aiBase: 'all', aiPoi: 'all', aiEvent: 'all', idText: '', ids: [] } };
    const previousBody = document.querySelector('.gt-wizard .modal-body');
    const sameStep = taskState.wizard.step === step && previousBody;
    const scrollTop = sameStep ? previousBody.scrollTop : 0;
    taskState.wizard.filtersExpanded = document.querySelector('.gt-extra-filters')?.open || false;
    taskState.wizard.step = step;
    document.getElementById('overlay').innerHTML = wizardBody();
    document.querySelector('.gt-wizard .modal-body').scrollTop = scrollTop;
    document.body.style.overflow = 'hidden';
  }
  function closeWizard() { taskState.wizard = null; closeOverlay(); render(); }

  function enterTask(item) {
    if (!item || !taskScopeIds().has(item.projectId) || !taskProject(item.projectId)) return;
    if (taskRoleKind() !== 'worker' || item.assigneeId !== personIdForRole()) { notify('这项任务未分配给当前执行人'); return; }
    if (!taskEditable(item)) { notify('此步骤不可编辑'); return; }
    const project = taskProject(item.projectId);
    const config = item.stage === 'event' && taskCity(item.projectId).configs.find(entry => entry.cameraId === item.cameraId);
    state.projectId = project.id;
    store.session.city = project.cityKey;
    persistSession();
    const before = copy(center()), previousContext = state.cameraTaskContext;
    if (item.statusCode === 'rework') taskStatus(item, 'reworking');
    else if (item.statusCode === 'pending') taskStatus(item, 'active');
    item.startedAt ||= timeNow();
    state.cameraTaskContext = { itemId: item.id, projectId: item.projectId, cameraId: item.cameraId, stage: item.stage };
    state.detail = null;
    state.search = '';
    log(item, item.statusCode === 'reworking' ? '开始整改' : '进入任务工作区');
    if (!persist()) { store.cameraTaskCenter = before; state.cameraTaskContext = previousContext; notify('任务未保存，本机存储不可用'); return; }
    if (item.stage === 'base') {
      navigate('cameras');
      openFrameworkDetail('cameras', item.cameraId);
    } else if (item.stage === 'poi') {
      navigate('bindings');
      window.SeeTimeMapOps?.openCamera(item.cameraId);
    } else {
      navigate('govData', 'configs');
      state.selected = config?.id || '';
      render();
    }
  }

  function dialogFacts(rows) {
    return `<dl class="gt-review-facts">${rows.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value === '' ? '—' : value ?? '—')}</dd></div>`).join('')}</dl>`;
  }

  function openTaskDialog({title, context, form, body, submitLabel}) {
    const trigger = document.activeElement?.closest('[data-task-action]');
    activeOverlay = { kind: 'governance-dialog', trigger };
    const overlay = document.getElementById('overlay');
    overlay.innerHTML = `<div class="modal-wrap gt-dialog-wrap"><section class="modal gt-action-dialog" role="dialog" aria-modal="true" aria-labelledby="gt-dialog-title">
      <header class="gt-dialog-head"><div><h2 tabindex="-1" id="gt-dialog-title">${esc(title)}</h2><p>${esc(context)}</p></div><button type="button" class="close-button" data-task-action="close-dialog" aria-label="关闭">${icon('close')}</button></header>
      <form ${form}><div class="gt-dialog-body">${body}<div class="form-error" data-task-error role="alert" hidden></div></div>
      <footer class="gt-dialog-footer"><button type="button" class="button" data-task-action="close-dialog">取消</button><button type="submit" class="button primary">${esc(submitLabel)}</button></footer></form>
    </section></div>`;
    document.body.style.overflow = 'hidden';
    overlay.querySelector('h2').focus({ preventScroll: true });
  }
  const closePlatformOverlay = closeOverlay;
  closeOverlay = function () {
    const trigger = activeOverlay?.kind === 'governance-dialog' && activeOverlay.trigger;
    closePlatformOverlay();
    if (!trigger) return;
    queueMicrotask(() => {
      const {taskAction, id} = trigger.dataset;
      const candidates = [...document.querySelectorAll('[data-task-action]')];
      const next = trigger.isConnected ? trigger : candidates.find(b => b.dataset.taskAction === taskAction && b.dataset.id === id);
      (next || document.querySelector('[data-people-owner]') || document.querySelector('[data-audit-task]') || document.querySelector('[role=tab][aria-selected=true]'))?.focus({preventScroll:true});
    });
  };
  function openAssignDialog(batchId) {
    const batch = scopedBatches().find(entry => entry.id === batchId);
    if (!batch || taskRoleKind() !== 'manager') return;
    if (batch.submittedAt) { notify('已提交的任务无法更换治理人。'); return; }
    const items = scopedItems().filter(item => item.batchId === batch.id);
    const owners = [...new Set(items.map(item => item.assigneeId))];
    const candidates = eligibleOwners(batch.projectId).filter(person => owners.length !== 1 || person.id !== owners[0]);
    if (!candidates.length) { notify('当前项目没有其他可接手的治理人。'); return; }
    openTaskDialog({
      title: '更换治理人', context: batch.name, form: `data-task-assign="${esc(batch.id)}"`,
      body: dialogFacts([['当前治理人', [...new Set(items.map(item => item.assignee))].join('、') || '待指定'], ['相机范围', `${new Set(items.map(item => item.cameraId)).size} 台`]]) +
        `<label class="gt-dialog-field">接手治理人<select name="assigneeId" required><option value="">请选择</option>${candidates.map(person => `<option value="${esc(person.id)}">${esc(person.name)}</option>`).join('')}</select></label>`,
      submitLabel: '确认更换'
    });
  }
  function changeTaskOwner(batchId, assigneeId) {
    const batch = scopedBatches().find(entry => entry.id === batchId), person = batch && eligibleOwners(batch.projectId).find(entry => entry.id === assigneeId);
    if (taskRoleKind() !== 'manager' || !batch || !person) throw new Error('请选择有效任务和治理人。');
    if (batch.submittedAt) throw new Error('已提交的任务无法更换治理人。');
    const before = copy(center());
    for (const item of center().items.filter(entry => entry.batchId === batch.id)) {
      const previous = item.assignee || '待指定';
      item.assigneeId = person.id; item.assignee = person.name;
      if (item.statusCode === 'team') taskStatus(item, 'pending');
      log(item, '更换治理人', `${previous} → ${person.name}`);
    }
    for (const plan of plansFor(batch.id)) { plan.assigneeId = person.id; plan.assignee = person.name; }
    batch.assigneeId = person.id; batch.assignee = person.name; batch.assignees = [person.name];
    if (!persist()) { store.cameraTaskCenter = before; throw new Error('治理人更换未保存，请重试。'); }
    closeOverlay(); render(); notify(`任务已交给${person.name}`);
  }
  function returnTargets(item, scope) {
    return scopedItems().filter(target => target.batchId === item.batchId && target.statusCode === 'complete'
      && target.currentSubmission && target.sealedVersion && (scope === 'package' || target.cameraId === item.cameraId));
  }
  function returnScopeHint(item, scope) {
    const count = new Set(returnTargets(item, scope).map(target => target.cameraId)).size;
    return scope === 'package' ? `整个任务的 ${count} 台相机将开放整改，完成后由当前治理人重新提交。`
      : `仅退回「${currentCameraName(item)}」。该相机的可操作步骤将开放整改。`;
  }
  function returnConflicts(item, scope) {
    const targets = returnTargets(item, scope);
    const keys = new Set(targets.map(row => row.cameraId + '/' + row.stage));
    const others = new Map(scopedBatches().filter(task => task.id !== item.batchId && !task.submittedAt).map(task => [task.id, task]));
    const occupied = [...scopedItems().filter(row => row.statusCode !== 'skipped' && !row.sealedVersion),
      ...center().plans.filter(plan => plan.status === '待基础信息治理')];
    return occupied.filter(row => others.has(row.batchId) && keys.has(row.cameraId + '/' + row.stage))
      .map(row => ({cameraId:row.cameraId, task:others.get(row.batchId)}));
  }
  function returnChoice(item, scope) {
    const conflicts = returnConflicts(item, scope);
    if (!conflicts.length) return '';
    const names = [...new Set(conflicts.map(row => row.task.name + '（' + row.task.assignee + '）'))];
    return `<p>相同相机和环节已有任务：${esc(names.join('、'))}。请决定先在哪里办理，另一项任务保留进度，等优先任务提交后继续。</p><label>优先办理<select name="priority" required><option value="">请选择</option><option value="original">先在本任务整改</option><option value="current">先完成现有任务</option></select></label>`;
  }
  function coordinateReturn(item, scope, priority) {
    const original = batchFor(item);
    const conflicts = returnConflicts(item, scope);
    if (conflicts.length && !['original','current'].includes(priority)) throw new Error('请选择优先办理的任务。');
    for (const {cameraId, task} of conflicts) {
      const [deferred, first] = priority === 'original' ? [task, original] : [original, task];
      const queue = [first];
      const seen = new Set();
      while (queue.length) {
        const next = queue.pop();
        if (next.id === deferred.id) throw new Error('两项任务不能互相等待，请调整优先办理顺序。');
        if (seen.has(next.id)) continue;
        seen.add(next.id);
        for (const link of heldBy(next)) {
          const dependency = center().batches.find(b => b.id === link.taskId);
          if (dependency) queue.push(dependency);
        }
      }
      deferred.waitingOn ||= [];
      if (!deferred.waitingOn.some(link => link.cameraId === cameraId && link.taskId === first.id)) deferred.waitingOn.push({cameraId, taskId:first.id});
    }
  }
  function submissionEvidence(stage, snapshot) {
    if (!snapshot) return '<p>此版本未保存提交内容。</p>';
    if (stage === 'base') return dialogFacts([
      ['相机名称',snapshot.name],['区县',snapshot.district],['安装位置',snapshot.installationPosition],
      ['经度（GCJ-02）',snapshot.longitude],['纬度（GCJ-02）',snapshot.latitude],['相机水印',snapshot.cameraWatermark],
      ['业务价值',CAMERA_VALUE_LABELS[snapshot.businessValue]],['价值判断依据',snapshot.valueReason]
    ]);
    if (stage === 'poi') return dialogFacts([['已挂载 POI',(snapshot.selectedPois || snapshot.mounts || []).join('、') || '未挂载']]);
    const {config, region, rule} = snapshot;
    const state = enabled => enabled == null ? '未记录' : enabled ? '启用' : '停用';
    const picture = region ? regionPreview(region) : '';
    return picture + dialogFacts([['检测配置',config?.name],['检测类型',config?.type],['检测开关',state(config?.enabled)],
      ['事件区域',region?.name],['事件规则',rule?.name],['规则开关',state(rule?.enabled)],
      ['持续确认时长',rule?.duration == null ? '' : rule.duration + ' 分钟'],['置信阈值',rule?.threshold == null ? '' : rule.threshold + '%']]);
  }
  function evidenceDetails(stage, receipt) {
    return `<details class="gt-evidence"><summary>查看提交详情</summary>${submissionEvidence(stage, receipt?.snapshot)}</details>`;
  }
  function openAuditDialog(item) {
    if (!needsAudit(item) || taskRoleKind() !== 'manager') return;
    const submission = item.currentSubmission, snapshot = submission.snapshot || {};
    const assignee = submission.operator || item.assignee;
    openTaskDialog({
      title: '质量抽查',
      context: `${submission.cameraName || item.cameraName} · ${STAGES[item.stage].label}`,
      form: `data-task-audit="${esc(item.id)}"`,
      body: `<section class="gt-review-submission"><header><h3>提交内容</h3><span>v${esc(submission.version)}</span></header>
        ${evidenceDetails(item.stage, submission)}<p>${esc(submission.operator || assignee)} 保存于 ${esc(submission.time)}</p></section>
        <fieldset class="gt-verdict"><legend>抽查结论</legend><div>
          <label><input type="radio" name="result" value="pass" checked>通过</label>
          <label><input type="radio" name="result" value="return">不合格，派回整改</label></div>
        </fieldset>
        <fieldset class="gt-return-fields" hidden disabled>
          <label class="gt-dialog-field">退回范围<select name="returnScope"><option value="camera">仅当前相机</option><option value="package">整个任务（全部相机）</option></select></label>
          <p class="gt-dialog-hint gt-return-scope-hint" aria-live="polite">${esc(returnScopeHint(item, 'camera'))}</p>
          <div data-return-conflicts>${returnChoice(item, 'camera')}</div><label class="gt-dialog-field">严重程度（选填）<select name="severity"><option value="">未指定</option><option>一般</option><option>重要</option><option>严重</option></select></label>
          <label class="gt-dialog-field">整改要求（必填）<textarea name="issue" required maxlength="300" placeholder="描述具体问题与预期修改结果"></textarea></label>
        </fieldset>`,
      submitLabel: '确认通过'
    });
  }
  function saveAudit(itemId, values) {
    const item = center().items.find(entry => entry.id === itemId), submission = item?.currentSubmission;
    if (taskRoleKind() !== 'manager' || !scopedItems().includes(item)) throw new Error('当前角色无权抽查此任务。');
    if (!needsAudit(item)) throw new Error('当前任务没有可抽查的已保存版本。');
    if (values.result === 'return' && !String(values.issue || '').trim()) throw new Error('请填写整改要求。');
    const returnScope = values.result === 'return' && values.returnScope === 'package' ? 'package' : 'camera';
    const targets = values.result === 'return' ? returnTargets(item, returnScope) : [];
    const before = copy(center());
    if (values.result === 'return') {
      try { coordinateReturn(item, returnScope, values.priority); } catch (error) { store.cameraTaskCenter = before; throw error; }
    }
    const entry = { id: `qa-${Date.now().toString(36)}`, itemId, projectId: item.projectId, batchId: item.batchId, cameraId: item.cameraId, cameraName: submission.cameraName || item.cameraName, stage: item.stage, stageName: item.stageName, executor: submission.operator || item.assignee, submissionVersion: submission.version, auditor: role().person, time: timeNow(), result: values.result === 'pass' ? '通过' : '不合格', returnScope, affectedItemIds: targets.map(target => target.id), severity: values.result === 'return' ? values.severity || '' : '', issue: values.result === 'return' ? String(values.issue).trim() : '', submission: copy(submission) };
    item.audits.push(entry); item.lastAuditedVersion = submission.version; center().audits.unshift(entry);
    if (values.result === 'return') {
      const batch = batchFor(item);
      batch.submittedAt = '';
      const flagged = new Map();
      for (const target of targets) {
        delete target.sealedVersion;
        if (!flagged.has(target.cameraId) || target.stage === item.stage) flagged.set(target.cameraId, target);
      }
      for (const target of flagged.values()) {
        target.issue = { title: '抽查退回整改', description: entry.issue, severity: entry.severity, reporter: entry.auditor, time: entry.time, resolved: false, auditId: entry.id };
        taskStatus(target, 'rework');
        log(target, '抽查退回相机', entry.issue);
      }
    } else log(item, '质量抽查通过', `提交 v${submission.version}`);
    if (!persist()) { store.cameraTaskCenter = before; throw new Error('抽查结果未保存，本机存储不可用。'); }
    closeOverlay(); taskState.selectedId = item.id; render(); notify(entry.result === '通过' ? '抽查结果已保存' : `已退回 ${new Set(targets.map(target => target.cameraId)).size} 台相机整改`);
  }

  function actionClick(event) {
    const button = event.target.closest?.('[data-task-action]');
    if (!button) return;
    const action = button.dataset.taskAction, id = button.dataset.id || '';
    event.preventDefault(); event.stopImmediatePropagation();
    if (['new-batch', 'wizard-publish', 'change-owner', 'audit'].includes(action) && taskRoleKind() !== 'manager') return;
    if (action === 'submit-task') {
      const batch = scopedBatches().find(entry => entry.id === id);
      if (taskRoleKind() !== 'worker' || !taskReady(batch)) { notify('当前任务不可提交'); return; }
      openTaskDialog({ title: '提交治理任务', context: batch.name, form: `data-task-final-submit="${esc(id)}"`, body: '<p>提交后，任务中的相机成果将锁定。管理员退回后可继续整改。</p>', submitLabel: '确认提交' });
      return;
    }
    if (action === 'new-batch') { openWizard(); return; }
    if (action === 'close-wizard') { closeWizard(); return; }
    if (action === 'wizard-back') { openWizard(Math.max(1, taskState.wizard.step - 1)); return; }
    if (action === 'wizard-next') {
      const wizard = taskState.wizard;
      if (wizard.step === 1 && !taskProject(wizard.projectId)) { showWizardError('请先选择所属项目。'); return; }
      if (wizard.step === 1) {
        wizard.cameraIds = wizardFilterCameras(wizard).map(cam => cam.id);
        wizard.acknowledged = false;
        if (!wizard.cameraIds.length) { showWizardError('当前范围没有匹配相机，请调整筛选条件。'); return; }
      }
      if (wizard.step === 2) {
        const { immediate, future, invalid } = wizardSummary(wizard);
        if (!immediate.length && !future.length) { showWizardError('所选范围没有适用步骤，请调整选择。'); return; }
        if (invalid.length && !wizard.acknowledged) { showWizardError('请先核对排除原因。'); return; }
      }
      openWizard(wizard.step + 1); return;
    }
    if (action === 'wizard-publish') {
      const wizard = taskState.wizard; wizard.name = document.querySelector('[data-task-batch-name]')?.value || wizard.name;
      try { createBatch(wizard); closeOverlay(); } catch (error) { showWizardError(error.message); }
      return;
    }
    if (action === 'audit-pool' || action === 'audit-all') {
      const ids = [...new Set(scopedItems().filter(needsAudit).map(item => item.batchId))];
      Object.assign(taskState, { tab: 'quality', batchId: '', selectedId: '', auditPerson: '', pendingAuditOnly: action === 'audit-pool',
        auditTask: action === 'audit-pool' && ids.length === 1 ? ids[0] : '' });
      render(); return;
    }
    if (action === 'audit-scope') { taskState.auditTask = id; taskState.selectedId = ''; render(); return; }
    if (action === 'dashboard-status') { taskState.tab = 'batches'; taskState.batchId = ''; taskState.homeStatus = id; render(); return; }
    if (action === 'home-filter') { taskState.homeStatus = id; render(); return; }
    if (action === 'tab') { taskState.pendingAuditOnly = false; taskState.batchId = ''; taskState.tab = id; taskState.selectedId = ''; render(); return; }
    if (action === 'close-detail') { taskState.selectedId = ''; render(); return; }
    if (action === 'detail') {
      taskState.selectedId = id;
      render(); document.querySelector('.gt-detail')?.focus(); return;
    }
    if (action === 'batch-detail' || action === 'batch-clear') {
      if (taskRoleKind() === 'manager' && taskState.tab !== 'people') taskState.tab = 'batches';
      taskState.stage = 'all'; taskState.filter = 'all'; taskState.search = ''; taskState.batchId = action === 'batch-clear' ? '' : id; taskState.selectedId = '';
      render(); document.querySelector('.gt-batch-tasks')?.focus(); return;
    }
    if (action === 'open') { enterTask(center().items.find(item => item.id === id)); return; }
    if (action === 'return') { state.cameraTaskContext = null; state.detail = null; navigate('cameraTasks'); return; }
    if (action === 'change-owner') { openAssignDialog(id); return; }
    if (action === 'audit') { const item = center().items.find(entry => entry.id === id); if (item) openAuditDialog(item); return; }
    if (action === 'close-dialog') { closeOverlay(); return; }
  }
  function showWizardError(message) { const error = document.querySelector('[data-task-error]'); if (error) { error.hidden = false; error.textContent = message; } else notify(message); }
  document.addEventListener('click', actionClick, true);
  document.addEventListener('change', event => {
    const target = event.target;
    if (target.matches('[data-task-audit] select[name=returnScope]')) {
      const item = center().items.find(entry => entry.id === target.form.dataset.taskAudit);
      if (item) {
        target.form.querySelector('.gt-return-scope-hint').textContent = returnScopeHint(item, target.value);
        target.form.querySelector('[data-return-conflicts]').innerHTML = returnChoice(item, target.value);
      }
      return;
    }
    if (target.matches('[data-task-audit] input[name=result]')) {
      const form = target.form, returning = target.value === 'return';
      const fields = form.querySelector('.gt-return-fields');
      fields.hidden = fields.disabled = !returning;
      form.querySelector('[type=submit]').textContent = returning ? '派回整改' : '确认通过';
      form.querySelector('[data-task-error]').hidden = true;
      return;
    }
    if (target.matches('[data-task-ack]') && taskState.wizard) { taskState.wizard.acknowledged = target.checked; return; }
    if (target.matches('[data-task-person]') && taskState.wizard) { const id = target.dataset.taskPerson; taskState.wizard.people = target.checked ? [...new Set([...taskState.wizard.people, id])] : taskState.wizard.people.filter(value => value !== id); openWizard(3); return; }
    if (target.matches('[data-task-filter]')) { taskState.filter = target.value; render(); return; }
    if (target.matches('[data-task-stage]')) { taskState.stage = target.value; render(); return; }
    if (target.matches('[data-audit-person]')) { taskState.auditPerson = target.value; taskState.auditTask = ''; taskState.selectedId = ''; render(); return; }
    if (target.matches('[data-audit-task]')) { taskState.auditTask = target.value; taskState.selectedId = ''; render(); return; }
    if (target.matches('[data-task-project]')) { taskState.pendingAuditOnly = false; taskState.auditPerson = ''; taskState.auditTask = ''; }
    if (target.matches('[data-people-owner]') && taskRoleKind() === 'manager') {
      taskState.peopleOwner = target.value; taskState.batchId = ''; taskState.selectedId = ''; render(); return;
    }
    if (target.matches('[data-task-project]')) { taskState.peopleOwner = ''; taskState.homeStatus = '全部任务'; taskState.projectId = target.value; if (taskRoleKind() === 'manager') localStorage.setItem('gt-project-' + store.session.role, target.value); taskState.batchId = ''; taskState.selectedId = ''; render(); return; }
    if (target.matches('[data-task-wizard-project]') && taskState.wizard) {
      taskState.wizard.projectId = target.value;
      taskState.wizard.people = eligibleOwners(target.value).map(person => person.id);
      taskState.wizard.cameraIds = [];
      taskState.wizard.filter = { issue: 'all', query: '', district: 'all', street: 'all', source: 'all', batch: 'all', runtime: 'all', aiBase: 'all', aiPoi: 'all', aiEvent: 'all', idText: '', ids: [] };
      taskState.wizard.acknowledged = false;
      openWizard(taskState.wizard.step); return;
    }
    if (target.matches('[data-task-filter-key]') && taskState.wizard) {
      const key = target.dataset.taskFilterKey === '区县' ? 'district' : target.dataset.taskFilterKey === '街道' ? 'street' : target.dataset.taskFilterKey === '接入来源' ? 'source' : target.dataset.taskFilterKey === '来源批次' ? 'batch' : target.dataset.taskFilterKey === '核验类型' ? 'issue' : 'runtime';
      taskState.wizard.filter[key] = target.value; openWizard(); return;
    }
    if (target.matches('[data-task-ai-filter]') && taskState.wizard) { taskState.wizard.filter[target.dataset.taskAiFilter] = target.value; openWizard(); return; }
    if (target.matches('[data-task-wiz-setting]') && taskState.wizard) { const key = target.dataset.taskWizSetting; taskState.wizard[key] = target.value; openWizard(taskState.wizard.step); }
  }, true);
  document.addEventListener('input', event => {
    if (event.target.matches('[data-exclusion-query]') && taskState.wizard) {
      document.querySelector('[data-exclusion-results]').innerHTML = exclusionResults(wizardSummary(taskState.wizard).invalid, event.target.value);
    }
    if (event.target.matches('[data-task-wizard-query], [data-task-id-scope]') && taskState.wizard) {
      const filter = taskState.wizard.filter;
      if (event.target.matches('[data-task-id-scope]')) {
        filter.idText = event.target.value;
        filter.ids = [...new Set(filter.idText.split(/[\s,，;；]+/).filter(Boolean))];
      } else filter.query = event.target.value.trim();
      const cameras = wizardFilterCameras(taskState.wizard);
      document.querySelector('[data-task-match-count]').textContent = cameras.length + ' 台';
      document.querySelector('[data-task-review-count]').textContent = cameras.filter(isReviewCamera).length + ' 台';
      document.querySelector('[data-task-id-feedback]').innerHTML = idMatchFeedback(taskState.wizard, cameras);
      const next = document.querySelector('[data-task-action="wizard-next"]');
      next.disabled = !cameras.length;
      next.textContent = scopeNextLabel(taskState.wizard, cameras);
    }
    if (event.target.matches('[data-task-batch-name]') && taskState.wizard) taskState.wizard.name = event.target.value;
  }, true);
  document.addEventListener('submit', event => {
    const form = event.target;
    if (form.matches('[data-task-first-config]')) {
      event.preventDefault(); event.stopImmediatePropagation();
      try {
        const item = requireWorkerStep('event', state.cameraTaskContext?.cameraId);
        if (!item || item.id !== form.dataset.taskFirstConfig || city().configs.some(config => config.cameraId === item.cameraId)) throw new Error('配置已变更，请重新打开任务。');
        const values = Object.fromEntries(new FormData(form));
        const rule = city().rules.find(rule => rule.id === values.ruleId);
        if (!rule) throw new Error('请选择检测规则。');
        beginBusinessSave(item, () => {
          if (values.regionId === 'full') {
            const region = { id: nextId('region'), name: '整个相机画面', cameraId: item.cameraId, x: 0, y: 0, w: 100, h: 100 };
            city().regions.push(region); values.regionId = region.id;
          }
          return oldSaveRecord('config', {...values, type: rule.type, cameraId: item.cameraId});
        });
      } catch (error) { const message = form.querySelector('[data-task-error]'); message.hidden = false; message.textContent = error.message; }
      return;
    }
    if (form.matches('[data-task-final-submit]')) {
      event.preventDefault(); event.stopImmediatePropagation();
      try { submitOwnedTask(form.dataset.taskFinalSubmit); } catch (error) { const message = form.querySelector('[data-task-error]'); message.hidden = false; message.textContent = error.message; }
      return;
    }
    if (form.matches('[data-task-search]')) { event.preventDefault(); event.stopImmediatePropagation(); taskState.search = String(new FormData(form).get('q') || '').trim(); render(); return; }
    if (form.matches('[data-task-assign]')) {
      event.preventDefault(); event.stopImmediatePropagation();
      try { changeTaskOwner(form.dataset.taskAssign, new FormData(form).get('assigneeId')); } catch (error) { notify(error.message); }
      return;
    }
    if (form.matches('[data-task-audit]')) {
      event.preventDefault(); event.stopImmediatePropagation();
      try { saveAudit(form.dataset.taskAudit, Object.fromEntries(new FormData(form))); } catch (error) { const el = form.querySelector('[data-task-error]'); if (el) { el.hidden = false; el.textContent = error.message; } }
    }
  }, true);

  function requireWorkerStep(stage, cameraId) {
    if (taskRoleKind() !== 'worker') return null;
    const context = state.cameraTaskContext;
    const item = context && center().items.find(entry => entry.id === context.itemId);
    if (!taskEditable(item) || item.stage !== stage || item.cameraId !== cameraId || item.projectId !== currentProject()?.id)
      throw new Error('请从本人任务中打开可编辑的相机步骤。已提交成果仅在退回后可修改。');
    return item;
  }
  const oldSaveCamera = saveCameraGovernance;
  saveCameraGovernance = function (values, id) {
    const item = requireWorkerStep('base', id);
    if (!item) return oldSaveCamera(values, id);
    return beginBusinessSave(item, () => oldSaveCamera(values, id));
  };
  const oldSaveRecord = saveRecord;
  saveRecord = function (kind, values, id = '') {
    if (taskRoleKind() !== 'worker' || !['config', 'region', 'rule'].includes(kind)) return oldSaveRecord(kind, values, id);
    const item = requireWorkerStep('event', kind === 'rule' ? state.cameraTaskContext?.cameraId : values.cameraId);
    const config = city().configs.find(entry => entry.cameraId === item.cameraId);
    if ((kind === 'config' && config?.id !== id) || (kind === 'region' && config?.regionId !== id)
      || (kind === 'rule' && (config?.ruleId !== id || city().configs.some(entry => entry.ruleId === id && entry.cameraId !== item.cameraId))))
      throw new Error('当前任务只能修改本相机的专属配置。');
    if (kind !== 'config') {
      const previous = item.statusCode;
      if (previous === 'complete') taskStatus(item, 'active');
      try { return oldSaveRecord(kind, values, id); }
      catch (error) { taskStatus(item, previous); throw error; }
    }
    return beginBusinessSave(item, () => oldSaveRecord(kind, values, id));
  };
  const previousDispatch = dispatchAction;
  dispatchAction = function (action, id = '') {
    if (taskRoleKind() === 'worker' && action === 'toggle-config') {
      try {
        const config = city().configs.find(entry => entry.id === id);
        requireWorkerStep('event', config?.cameraId);
        return previousDispatch(action, id);
      } catch (error) { notify(error.message); return false; }
    }
    return previousDispatch(action, id);
  };
  if (window.SeeTimeMapOps) window.SeeTimeMapOps.beforeTaskMountWrite = cameraId => requireWorkerStep('poi', cameraId);
  if (window.SeeTimeMapOps) window.SeeTimeMapOps.onMountSaved = function (cameraId) {
    const item = requireWorkerStep('poi', cameraId);
    if (!item) return;
    return beginBusinessSave(item, () => {
      const stored = persist();
      if (!stored) throw new Error('挂载关系已保存，但任务回执未保存；请联系项目管理员核对本机存储。');
      return stored;
    });
  };



  migrateSharedBatches();
  normalizeTaskNames();
  // State is derived by batchStatus; earlier stores also contained an obsolete label.
  for (const batch of center().batches) delete batch.status;
  for (const item of center().items) {
    if (item.lastSubmittedAt) {
      item.lastSavedAt ||= item.lastSubmittedAt;
      if (item.statusCode === 'complete') item.completedAt ||= item.lastSavedAt;
      delete item.lastSubmittedAt;
    }
  }
  // Retain the original report and its log. Removing the old hold must not
  // complete the step or discard a pending audit correction.
  for (const item of center().items) {
    if (item.statusCode !== 'blocked') continue;
    const rework = ['rework', 'reworking'].includes(item.blockedFrom);
    taskStatus(item, rework ? 'rework' : 'pending');
    delete item.blockedFrom;
  }
  render();
})();
