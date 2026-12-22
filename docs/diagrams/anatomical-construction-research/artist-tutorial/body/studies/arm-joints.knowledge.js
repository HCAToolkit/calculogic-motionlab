/* The rebuilt arm's joint proportions (#70, construction reset phase 2). Read from the first stage of the owner's drawing,
 * reference-drawings/arm-stages.png, as measured in audits/arm-reference.knowledge.mjs: each joint's radius as a fraction of the
 * length of one arm segment. These are the drawing-derived default proportions, not a permanent limit on how joints may vary.
 * Approved, with these segment relationships, on review of #81.
 * `of` names the segment a joint's size follows: the shoulder and elbow joints, the two ends of the upper arm, follow the upper-arm
 * length; the wrist joint, the distal end of the forearm, follows the forearm length. The drawing alone cannot tell these choices
 * apart (it shows one arm); they were chosen for local ownership, each joint following the segment it ends. */
const ArmJointProportions=Object.freeze({
 shoulder:Object.freeze({of:'upper',ratio:.169}),
 elbow:Object.freeze({of:'upper',ratio:.102}),
 wrist:Object.freeze({of:'fore',ratio:.0815})});
