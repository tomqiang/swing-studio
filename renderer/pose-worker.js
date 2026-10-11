// Classic worker is required by MediaPipe's Emscripten importScripts loader.
self.exports = {};
importScripts('../vendor/vision_bundle.js');
const { FilesetResolver, PoseLandmarker } = self.exports;
let model;
self.onmessage=async({data})=>{
  const {id,type,bitmap,t}=data;
  try {
    if(type==='init') {
      model?.close();
      const files = await FilesetResolver.forVisionTasks(new URL('../vendor/wasm', self.location.href).href);
      model=await PoseLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:new URL('../models/pose_landmarker_full.task',self.location.href).href,delegate:'CPU'},runningMode:'VIDEO',numPoses:2,minPoseDetectionConfidence:.6,minTrackingConfidence:.6});
      self.postMessage({id,ok:true});
    } else {
      const result=model.detectForVideo(bitmap,t);
      const p=result.landmarks[0]?.map(p=>({x:+p.x.toFixed(5),y:+p.y.toFixed(5),visibility:+p.visibility.toFixed(3)})) || [];
      self.postMessage({id,ok:true,p,poseCount:result.landmarks.length});
    }
  } catch(e) { self.postMessage({id,ok:false,error:e.message}); }
  finally { bitmap?.close(); }
};
