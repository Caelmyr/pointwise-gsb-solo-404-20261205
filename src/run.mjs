import {expose,freezeFrame} from './sensor.mjs';

export function travelLimits(source) {
  return source.height===2 ? {low:0,high:1} : {low:1,high:source.height-2};
}

export function start(source) {
  const limits = travelLimits(source);
  return {source,center:limits.low,heading:0,limits,frames:[],actions:[]};
}

export function act(run, action) {
  const {source,center,heading,limits,frames,actions} = run;
  if (actions.length>=4096) throw new RangeError('The action journal is full. Export or start a new scan.');
  let next = run;
  let record;
  switch (action?.type) {
    case 'move': {
      if (![-2,-1,1,2].includes(action.delta)) throw new RangeError('Move the carriage by one or two rows.');
      const goal = center+action.delta;
      if (goal<limits.low || goal>limits.high) throw new RangeError('The carriage is at its travel limit.');
      next = {...run,center:goal};
      record = {type:'move',delta:action.delta};
      break;
    }
    case 'turn':
      next = {...run,heading:180-heading};
      record = {type:'turn'};
      break;
    case 'sample':
      next = {...run,frames:[...frames,expose(source,frames.length+1,heading,center)]};
      record = {type:'sample'};
      break;
    case 'attach-frame': {
      if (action.frame?.plateId!==source.id) throw new TypeError('This raw frame belongs to a different plate.');
      const frame = freezeFrame(source,frames.length+1,action.frame);
      next = {...run,frames:[...frames,frame]};
      record = {type:'attach-frame',frame};
      break;
    }
    default: throw new RangeError('Choose a carriage or sensor action.');
  }
  return {...next,actions:[...actions,record]};
}

export function sweep(run, direction) {
  const target = direction===1?run.limits.high:run.limits.low;
  if (direction!==1 && direction!==-1) throw new RangeError('Choose a scan direction.');
  let next = act(run,{type:'sample'});
  while (next.center!==target) {
    next = act(act(next,{type:'move',delta:direction}),{type:'sample'});
  }
  return next;
}

export function replay(source, actions) {
  if (!Array.isArray(actions) || actions.length>4096) throw new TypeError('The scan journal needs an action list within its limit.');
  return actions.reduce(act,start(source));
}

export function undo(run) {
  return replay(run.source,run.actions.slice(0,-1));
}
