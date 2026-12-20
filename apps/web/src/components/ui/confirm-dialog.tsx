"use client"

import * as React from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export interface ConfirmDialogOptions {
  title: string
  description: React.ReactNode
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}

interface PendingConfirm extends ConfirmDialogOptions {
  resolve: (confirmed: boolean) => void
}

/**
 * Promise-based confirmation modal for destructive or high-impact actions.
 * Never use native browser confirm/alert/prompt dialogs; render the returned
 * dialog once and await requestConfirm({...}) in event handlers.
 */
export function useConfirmDialog() {
  const [pending, setPending] = React.useState<PendingConfirm | null>(null)
  const pendingRef = React.useRef<PendingConfirm | null>(null)

  const settle = React.useCallback((confirmed: boolean) => {
    const current = pendingRef.current
    if (!current) return
    pendingRef.current = null
    setPending(null)
    current.resolve(confirmed)
  }, [])

  const requestConfirm = React.useCallback((options: ConfirmDialogOptions) => {
    const current = pendingRef.current
    if (current) {
      pendingRef.current = null
      current.resolve(false)
    }
    return new Promise<boolean>((resolve) => {
      const next: PendingConfirm = { ...options, resolve }
      pendingRef.current = next
      setPending(next)
    })
  }, [])

  React.useEffect(
    () => () => {
      const current = pendingRef.current
      if (current) {
        pendingRef.current = null
        current.resolve(false)
      }
    },
    [],
  )

  const confirmDialog = (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open) settle(false)
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{pending?.title ?? "Confirm"}</DialogTitle>
          <DialogDescription>{pending?.description ?? ""}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => settle(false)}>
            {pending?.cancelLabel ?? "Cancel"}
          </Button>
          <Button
            type="button"
            variant={pending?.destructive ? "destructive" : "default"}
            onClick={() => settle(true)}
          >
            {pending?.confirmLabel ?? "Confirm"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )

  return { requestConfirm, confirmDialog }
}
