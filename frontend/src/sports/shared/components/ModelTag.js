import React from 'react';
import { MODEL_VERSION, isOlderModel, modelOf } from '../api/modelVersion';

// Picks or a parlay an older betting model made (modelVersion.js): a small tag
// saying which, and the current one: BETTING MODEL 1.0 (NOW 1.1). Nothing for
// the current model.
const ModelTag = ({ of }) => {
  if (!isOlderModel(of)) return null;
  return (
    <div className="model-tag" title="Made before the betting model changed: kept as it was">
      BETTING MODEL {modelOf(of)} <span className="model-tag-now">(NOW {MODEL_VERSION})</span>
    </div>
  );
};

export default ModelTag;
