import {isOfflineModuleContext} from '@webmusic/kernel/module';

/** Where the offline render of a module graph ends, in context seconds; undefined for a context that sounds live. */
export function renderEndSeconds(context: BaseAudioContext): number | undefined {
  const {length} = context as OfflineAudioContext;
  return isOfflineModuleContext(context) && length > 0 ? length / context.sampleRate : undefined;
}

/**
 * The same end when the browser cannot stop a render on its way: Firefox has
 * no `OfflineAudioContext.suspend`, so nothing ticks a scheduler there, and
 * all that is to sound must be scheduled before the start.
 */
export function unstoppableRenderEnd(context: BaseAudioContext): number | undefined {
  return typeof (context as Partial<OfflineAudioContext>).suspend === 'function' ? undefined : renderEndSeconds(context);
}
