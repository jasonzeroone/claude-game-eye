export function checkBuild(first, current) {
  if (first && (first.fingerprint !== current.fingerprint || first.bridgeFingerprint !== current.bridgeFingerprint))
    throw Error('Sands inputs changed between viewports. Rerun with one build.');
}

function controlChanges(reference, after) {
  const current = new Map(after?.controls?.map(row => [row.id, row]));
  const issues = [];
  for (const control of reference?.controls ?? []) {
    const next = current.get(control.id);
    if (!after || after.incomplete || (next && (!next.disabled || control.disabled))) continue;
    issues.push({
      id: 'availability:' + control.id, controlId: control.id, severity: 'warning',
      title: control.name + (next ? ' is now disabled' : ' is missing'),
      detail: 'Check whether this change was intentional in the same scenario.',
      rect: next?.rect ?? control.rect,
    });
  }
  return issues;
}

// Static Editor reports cannot verify runtime checks. Require the subject
// and the corresponding measurements before retiring a previous finding.
function checkedInEditor(id, report) {
  const [rule, ...parts] = id.split('/');
  const path = parts.join('/');
  const item = report.objects?.find(o=>o.path===path);
  const motion = report.animations?.find(a=>a.path===path);
  switch (rule) {
    case 'terrain-gap':
    case 'terrain-buried': return item?.hasTerrainSample;
    case 'missing-script': return Array.isArray(item?.components);
    case 'dark-light': return report.lights?.some(l=>l.path===path && l.enabled);
    case 'duplicate-mesh': return item?.placementChecked === true;
    case 'animation-controller': return motion?.enabled && motion.controller;
    case 'animation-speed': return motion?.enabled && motion.controller && motion.speed !== 0;
    case 'animation-stalled': return report.summary.profiledFrames >= 120 && motion?.samples >= 120 &&
      motion.enabled && motion.speed !== 0 && (motion.advances > 0 || motion.transitions > 0);
    case 'animation-clip': return report.animations?.some(a=>a.clips?.some((clip,index)=>
      path === a.path+'/'+clip.name+'['+(index+1)+']' && clip.duration>0 && clip.unboundPaths===0));
    default: return false;
  }
}

export function compareFindings(before, after, reference = before) {
  const old = new Map(before?.findings.map(row => [row.id, row]));
  const result = [];
  for (const issue of [...(after?.findings ?? []), ...controlChanges(reference, after)]) {
    const known = old.delete(issue.id);
    result.push({ ...issue, status: known ? 'open' : before ? 'new' : 'observed' });
  }
  for (const issue of old.values()) {
    const subject = after?.controls?.find(control => control.id === issue.controlId);
    const partialVerified = !issue.id.startsWith('partial/') || (subject?.sampleCount > 1 &&
      !subject.clipped && !subject.blockedBy && subject.hitCount === subject.sampleCount);
    const verified = after && !after.incomplete && partialVerified && (after.summary
      ? checkedInEditor(issue.id,after)
      : !issue.controlId || (subject && !subject.disabled && !subject.ambiguous && !issue.ambiguous));
    result.push({ ...issue, status: verified ? 'resolved' : 'unverified' });
  }
  return result;
}
