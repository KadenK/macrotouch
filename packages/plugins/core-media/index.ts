import { definePlugin } from '../../plugin-sdk'
import multimediaControl from './actions/multimediaControl'
import nowPlaying from './actions/nowPlaying'

export default definePlugin({ actions: [multimediaControl, nowPlaying] })
