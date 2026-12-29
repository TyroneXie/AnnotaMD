import { registerHistoryHandlers } from '../documentHistory'
import { registerBootInfo } from './bootInfo'
import { registerFsHandlers } from './fs'
import { registerPathHandlers } from './paths'
import { registerRipgrepHandlers } from './ripgrep'
import { registerUploaderHandlers } from './uploader'
import { registerFontsHandlers } from './fonts'
import { registerShellHandlers } from './shell'
import { registerWindowHandlers } from './window'
import { registerCmdHandlers } from './cmd'
import { registerI18nHandlers } from './i18n'
import { registerCommentHandlers } from './comments'
import { registerMcpClientHandlers } from './mcpClients'
import { registerAgentTurnHandlers } from './agentTurns'
import { registerAiWorkspaceHandlers } from './aiWorkspace'
import { registerPiProviderHandlers } from './piProvider'
import { registerAppUpdater } from '../updater'

export const registerSandboxIpcHandlers = (): void => {
  registerBootInfo()
  registerFsHandlers()
  registerPathHandlers()
  registerRipgrepHandlers()
  registerUploaderHandlers()
  registerFontsHandlers()
  registerShellHandlers()
  registerWindowHandlers()
  registerCmdHandlers()
  registerI18nHandlers()
  registerCommentHandlers()
  registerHistoryHandlers()
  registerMcpClientHandlers()
  registerAgentTurnHandlers()
  registerAiWorkspaceHandlers()
  registerPiProviderHandlers()
  registerAppUpdater()
}
