/**
 * Editor to master (Electron, on exit), and master to its action servers: shut down. Editor-only.
 *
 * The master stops its local Action Server before it goes.
 */
export interface Quit {
  type: 'quit'
}
