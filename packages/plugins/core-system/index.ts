import { definePlugin } from '../../plugin-sdk'
import launchApp from './actions/launchApp'
import shellCommand from './actions/shellCommand'
import sendNotification from './actions/sendNotification'
import systemStats from './actions/systemStats'
import openUrl from './actions/openUrl'
import openPath from './actions/openPath'
import setClipboard from './actions/setClipboard'
import powerControl from './actions/powerControl'

export default definePlugin({
  actions: [launchApp, shellCommand, sendNotification, openUrl, openPath, setClipboard, powerControl, systemStats],
})
