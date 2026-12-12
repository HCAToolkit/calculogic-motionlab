/* Authoritative ranges and units for the core head parameters. Defaults stay in HeadGeometry.defaults.
   Lessons may present a parameter with their own label, step or a narrower range, never a wider one.
   Contour and feature parameters keep their own definitions (FaceContour.controls, FacialFeatures.controls). */
const HeadParameters={
 eyeWidth:{min:4,max:6,unit:'eye widths across the facial square'},
 mouth:{min:20,max:50,unit:'% of the lower third'},
 bulge:{min:0,max:100,unit:'% side curvature'},
 jaw:{min:35,max:100,unit:'% jaw contour'},
 width:{min:75,max:125,unit:'% of original head width'},
 height:{min:75,max:125,unit:'% of original head height'},
 earOut:{min:0,max:100,unit:'% horizontal ear placement'},
 earHeight:{min:-20,max:20,unit:'% of a facial third, + = down'},
 jawFollow:{min:0,max:100,unit:'% the jaw hinge follows the ear'},
 cranialArc:{min:0,max:100,unit:'% of the upper cranial arc shown'},
 forehead:{min:70,max:155,unit:'% of the original third'},
 midface:{min:45,max:140,unit:'% of the original third'},
 lowerFace:{min:45,max:140,unit:'% of the original third'},
 faceWidth:{min:75,max:110,unit:'% of the original square'},
 eyeOpening:{min:60,max:180,unit:'% of the original shape'},
 noseWidth:{min:50,max:150,unit:'%'},
 mouthWidth:{min:50,max:140,unit:'%'}
};
