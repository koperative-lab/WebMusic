// The parameters of a module and of each insert on its chain, as groups a
// panel shows (DEC-108). Kernel owns them since DEC-152, so `<audio-panel>`
// and `<score-synth-panel>`'s effects section group alike; this entry keeps
// exporting them for code written against Audio's Headless entry.

export {parameterGroupsOf, watchParameterGroups, type ParameterGroup} from '@webmusic/kernel/module';
