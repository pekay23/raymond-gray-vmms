export function vehicleTaskClass(serviceKind:string) {
  return serviceKind==='routine-maintenance'?'routine-service'
    :serviceKind==='repair-maintenance'?'repair'
    :serviceKind==='ev-assessment'?'ev-assessment'
    :serviceKind==='psai'||serviceKind==='service-centre-pdi'?'inspection':null;
}
