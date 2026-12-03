import { definePlugin } from '../../plugin-sdk'
import multimediaControl from './multimediaControl'
import nowPlaying from './nowPlaying'

export default definePlugin({ actions: [multimediaControl, nowPlaying] })
