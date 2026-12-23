import {analyzePixels} from './photo.mjs';
import {comparePhotoRegions} from './photo-comparison.mjs';

export function measurePhoto({primary,reference,rois,controlId,parameters,anchors}){
  const {image,pixels,simulated}=primary;
  const result=analyzePixels(image.width,image.height,pixels,rois,controlId,parameters,simulated,image);
  return reference ? comparePhotoRegions(result,reference,anchors) : result;
}
