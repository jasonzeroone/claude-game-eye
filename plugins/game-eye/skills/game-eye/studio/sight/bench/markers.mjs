// Calibrated appearance and candidate uses. This palette carries no object poses.
export const targets=[
  ['pillar','#17cfbf','blocking'],
  ['cache','#ffaf32','grabbable'],
  ['beacon','#ad70ff','light source'],
  ['drone','#ff496e','moving hazard']
].map(([label,color,use])=>({label,color,tolerance:20,minArea:24,affordances:[use]}));
