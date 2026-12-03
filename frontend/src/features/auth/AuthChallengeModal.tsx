import React, { useEffect, useState } from 'react'
import { ShieldAlert, ShieldCheck, KeyRound } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Checkbox, Field, PasswordInput, TextInput } from '../../components/ui/Field'
import { AppAPI, model } from '../../services/api'
import { useAppStore } from '../../store/useAppStore'

export const AuthChallengeModal: React.FC = () => {
  const { authQueue, removeAuthChallenge, toast } = useAppStore()
  const authChallenge = authQueue[0] || null

  const [answers, setAnswers] = useState<string[]>([])
  const [remember, setRemember] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!authChallenge) return
    setAnswers((authChallenge.prompts || []).map(() => ''))
    setRemember(authChallenge.kind === 'password' || authChallenge.kind === 'passphrase')
    setSubmitting(false)
  }, [authChallenge?.challengeId])

  if (!authChallenge) return null

  const submit = async (approved: boolean) => {
    if (submitting) return
    setSubmitting(true)
    const cid = authChallenge.challengeId
    try {
      const ok = await AppAPI.RespondAuthChallenge(
        model.AuthChallengeResponse.createFrom({
          challengeId: cid,
          approved,
          answers,
          remember,
        }),
      )
      if (!ok && approved) {
        toast('该验证请求已超时或已取消', 'info')
      }
    } finally {
      removeAuthChallenge(cid)
      setSubmitting(false)
    }
  }

  const isHostKey = authChallenge.kind === 'host-key'
  const isChanged = !!authChallenge.hostKey?.isChanged
  const queueHint = authQueue.length > 1 ? `（队列 1 / ${authQueue.length}）` : ''

  return (
    <Modal
      open={true}
      title={`${authChallenge.title || '连接验证'}${queueHint}`}
      subtitle={authChallenge.hostName}
      onClose={() => submit(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => submit(false)} disabled={submitting}>
            拒绝 / 取消
          </Button>
          <Button
            variant={isChanged ? 'danger' : 'primary'}
            onClick={() => submit(true)}
            disabled={submitting}
          >
            {isHostKey ? (isChanged ? '仍要覆盖信任并连接' : '信任此指纹并连接') : '确认提交'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div
          className={`flex items-start gap-2.5 p-3 rounded-[5px] border text-xs ${
            isChanged
              ? 'border-[var(--xs-error)] xs-text'
              : 'xs-border bg-[var(--xs-input-bg)] xs-text-sub'
          }`}
          style={isChanged ? { backgroundColor: 'rgba(198, 92, 99, 0.10)' } : undefined}
        >
          {isChanged ? (
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--xs-error)' }} />
          ) : isHostKey ? (
            <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--xs-accent)' }} />
          ) : (
            <KeyRound className="w-5 h-5 shrink-0 mt-0.5" style={{ color: 'var(--xs-accent)' }} />
          )}
          <div className="leading-relaxed">{authChallenge.instruction}</div>
        </div>

        {isHostKey && authChallenge.hostKey && (
          <div className="space-y-2 rounded-[5px] bg-[var(--xs-code-bg)] border xs-border p-3 font-mono text-xs">
            <div className="flex justify-between gap-2">
              <span className="xs-text-muted">主机地址</span>
              <span className="xs-text font-semibold">{authChallenge.hostKey.hostPort}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="xs-text-muted">算法类型</span>
              <span style={{ color: 'var(--xs-accent)' }}>{authChallenge.hostKey.keyType}</span>
            </div>
            <div>
              <div className="xs-text-muted mb-1">当前指纹 (SHA256)</div>
              <div
                className="p-2 rounded-[4px] border xs-border bg-[var(--xs-input-bg)] break-all"
                style={{ color: 'var(--xs-online)' }}
              >
                {authChallenge.hostKey.fingerprint}
              </div>
            </div>
            {authChallenge.hostKey.previousFingerprint && (
              <div>
                <div className="mb-1" style={{ color: 'var(--xs-error)' }}>上次信任的指纹</div>
                <div
                  className="p-2 rounded-[4px] border border-[var(--xs-error)] break-all"
                  style={{ backgroundColor: 'rgba(198, 92, 99, 0.08)', color: 'var(--xs-error)' }}
                >
                  {authChallenge.hostKey.previousFingerprint}
                </div>
              </div>
            )}
          </div>
        )}

        {!isHostKey && authChallenge.prompts && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              submit(true)
            }}
          >
            {authChallenge.prompts.map((p: model.PromptItem, idx: number) => (
              <Field key={idx} label={p.prompt || '请输入验证信息'}>
                {p.echo ? (
                  <TextInput
                    autoFocus={idx === 0}
                    value={answers[idx] || ''}
                    onChange={(e) => {
                      const next = [...answers]
                      next[idx] = e.target.value
                      setAnswers(next)
                    }}
                  />
                ) : (
                  <PasswordInput
                    autoFocus={idx === 0}
                    value={answers[idx] || ''}
                    onChange={(e) => {
                      const next = [...answers]
                      next[idx] = e.target.value
                      setAnswers(next)
                    }}
                  />
                )}
              </Field>
            ))}

            {(authChallenge.kind === 'password' || authChallenge.kind === 'passphrase') && (
              <Checkbox
                checked={remember}
                onChange={setRemember}
                label="认证成功后记住此凭据（Windows DPAPI 加密保存，下次免输）"
              />
            )}
            <button type="submit" className="hidden" />
          </form>
        )}
      </div>
    </Modal>
  )
}
