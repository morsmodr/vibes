import {levels} from '../../src/reach/calendar.ts'
import {prepare,start,advance} from '../../src/reach/season.ts'
import {action,index,match,centre} from '../../src/reach/plan.ts'
import {kernels} from '../../checks/one-dam/generate.mjs'
import {waterOnHome} from '../../src/houses.ts'
for(const level of levels.filter(l=>l.seed===20280403||l.seed>4294967295)){
  const basin=level.seed>4294967295
  for (const [cross,raised] of basin?[[1,[0]],[0,[0]]]:[[1,[2]],[1,[]]]){
    const site=level.sites[cross], m=match(level,null), {run}=prepare(m,kernels())
    const {game,sim}=run
    const at=c=>[c.x-127.5,+sim.terrain[index(c)].toFixed(2),c.y-127.5]
    console.log(level.seed,level.allowance,cross,raised,centre(site),run.phases.map(p=>p.kind+Math.round(p.start)).join(' '),game.homes.map(at),game.farms.map(at))
    if(!start(run,action(m,{site:site.id,raised}))) throw Error('plan')
    for (const t of [30,45,65,95,130,150,169,175,178,180,182,184,190,199,200,201,202,205,210,220,240,260,270,275,280,285,290,300]){
      advance(run,t*48-run.played)
      const i=index(site)+Math.floor(site.length/2)
      console.log(t,...[-4,0,4].map(j=>sim.depth[i+256*j].toFixed(2)),game.homes.map(h=>h.loss?'x':waterOnHome(h,256,sim.depth).toFixed(2)).join(' '),game.farms.map(f=>f.state[0]+Math.round(f.health*100)).join(' '))
    }
    console.log(game.losses,game.result,game.farms.map(f=>f.grain))
  }
}
