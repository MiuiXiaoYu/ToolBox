export class FeishuAskError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'FeishuAskError'
    this.code = code
    this.details = details
  }
}
