import {loadKernels} from '../../src/reach/kernel.ts'
import {inspect} from './gate-flow.js'
try {
  const kernels=await loadKernels()
  if(!kernels)throw Error('Missing pipes.wasm')
  for(const sample of inspect(kernels))self.postMessage(sample)
  self.postMessage('ready')
} catch(e) {self.postMessage({error:String(e)})}
self.close()
