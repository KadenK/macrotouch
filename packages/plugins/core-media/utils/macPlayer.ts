import type { PluginContext } from '../../../plugin-sdk/index'

/** Separates the fields of a track. No title has this character in it. */
export const SEP = '\x1f'

/** MediaRemote's own numbers for what a player can be told. */
const COMMANDS = { playpause: 2, nexttrack: 4, previoustrack: 5 }
export type MacPlayerCommand = keyof typeof COMMANDS

/**
 * Whatever plays, in any app or web page, as Control Center shows it. Apple has no public API for this. MediaRemote
 * only answers Apple's own programs, and `osascript` is one. It needs no permission, unlike pressing the media keys.
 */
const SCRIPT = `
ObjC.import('Foundation')
$.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/MediaRemote.framework').load
ObjC.bindFunction('MRMediaRemoteSendCommand', ['bool', ['int', 'id']])
const request = $.NSClassFromString('MRNowPlayingRequest')

const wait = (seconds) => $.NSThread.sleepForTimeInterval(seconds)
// In pixels. Asked for 256 or more, macOS 27 gave one of 150 for a new track.
const COVER_SIZE = 240

function send(command) {
  // Without a player, macOS would open Music.
  if (!ObjC.unwrap(request.localNowPlayingPlayerPath.client.displayName)) return 'nothing'
  const accepted = $.MRMediaRemoteSendCommand(Number(command), $())
  // It is sent in the background, and is lost if this ends first.
  wait(0.3)
  return accepted ? 'sent' : 'refused'
}

/** The cover, which macOS only hands over when asked for one of a certain size. */
function loadCover() {
  const queue = $.NSClassFromString('MRPlaybackQueueRequest').defaultPlaybackQueueRequest
  queue.setArtworkWidth(COVER_SIZE)
  queue.setArtworkHeight(COVER_SIZE)
  const player = $.NSClassFromString('MRDestination').alloc.initWithPlayerPath(request.localNowPlayingPlayerPath)
  const config = $.NSClassFromString('MRNowPlayingControllerConfiguration').alloc.initWithDestination(player)
  config.setRequestPlaybackQueue(true)
  config.setPlaybackQueueRequest(queue)
  config.setSingleShot(true)
  const controller = $.NSClassFromString('MRNowPlayingController').alloc.initWithConfiguration(config)
  controller.beginLoadingUpdates
  let cover
  for (let tries = 0; tries < 20 && !cover; tries++) {
    wait(0.025)
    const response = controller.response
    if (response.isNil() || response.playbackQueue.isNil() || !response.playbackQueue.contentItems.count) continue
    const art = response.playbackQueue.contentItems.objectAtIndex(0).artwork
    if (!art.isNil() && !art.imageData.isNil()) cover = art
  }
  controller.endLoadingUpdates
  return cover
}

function track(artFile, savedCover) {
  const item = request.localNowPlayingItem
  const info = item.nowPlayingInfo
  if (!info || info.isNil()) return ''
  const text = (name) => ObjC.unwrap(info.objectForKey('kMRMediaRemoteNowPlayingInfo' + name)) || ''
  const fields = [text('Title'), text('Artist'), text('Album')]
  let cover = ''
  let hasCover = item.metadata.artworkAvailable
  if (hasCover) {
    cover = [text('ArtworkIdentifier'), ...fields].join(' ')
    if (cover !== savedCover) {
      let art
      try {
        art = loadCover()
      } catch {
        // Another version of macOS may do this differently. The title is still worth showing.
      }
      if (art) art.imageData.writeToFileAtomically(artFile, true)
      hasCover = !!art
      // A smaller one may be followed by a better one, so ask again with the next reading.
      if (!art || art.width < COVER_SIZE) cover = ''
    }
  }
  const state = request.localIsPlaying ? 'playing' : 'paused'
  return [state, ...fields, hasCover ? artFile : '', cover].join(String.fromCharCode(31))
}

function run([what, ...args]) {
  if (what === 'send') return send(...args)
  if (what === 'track') return track(...args)
  return String(request.localIsPlaying)
}
`

const ask = async (ctx: PluginContext, ...args: string[]) =>
  (await ctx.spawn('osascript', ['-l', 'JavaScript', '-e', SCRIPT, ...args])).trim()

/** Tells whatever plays, or played last, what to do. */
export async function tellMacPlayer(command: MacPlayerCommand, ctx: PluginContext): Promise<void> {
  const answer = await ask(ctx, 'send', String(COMMANDS[command]))
  if (answer === 'nothing') throw new Error('Nothing is playing')
  if (answer !== 'sent') throw new Error('macOS did not pass this on to the player')
}

export const isMacPlaying = async (ctx: PluginContext): Promise<boolean> => (await ask(ctx, 'playing')) === 'true'

/** Which cover `artFile` has now, so that it is loaded once per track and not with every reading. */
let savedCover = ''

/** The state, title, artist, album and cover with SEP in between, or nothing. The cover is saved as `artFile`. */
export async function readMacTrack(ctx: PluginContext, artFile: string): Promise<string> {
  const out = await ask(ctx, 'track', artFile, savedCover)
  savedCover = out.split(SEP)[5] ?? ''
  return out
}
