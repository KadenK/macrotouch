import { definePlugin } from '../../plugin-sdk/index'
import keyCombo from './actions/keyCombo'
import typeText from './actions/typeText'

export default definePlugin({ actions: [keyCombo, typeText] })
