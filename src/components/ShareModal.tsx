import { useState } from 'react'
import { Modal } from './Modal'

const REDDIT_PATH =
  'M24 11.779c0-1.459-1.192-2.645-2.657-2.645-.715 0-1.363.286-1.84.746-1.81-1.191-4.259-1.949-6.971-2.046l1.483-4.669 4.016.941-.006.058c0 1.193.975 2.163 2.174 2.163 1.198 0 2.172-.97 2.172-2.163s-.975-2.164-2.172-2.164c-.92 0-1.704.574-2.021 1.379l-4.329-1.015c-.189-.046-.381.063-.44.249l-1.654 5.207c-2.846.034-5.409.793-7.3 2.025-.474-.438-1.103-.712-1.799-.712-1.465 0-2.656 1.187-2.656 2.646 0 1.063.633 1.977 1.539 2.394-.041.224-.064.452-.064.685 0 3.473 4.038 6.295 9.001 6.295 4.962 0 9-2.822 9-6.295 0-.232-.023-.459-.063-.683.91-.417 1.546-1.331 1.546-2.396zm-15.224 1.939c0-.834.679-1.513 1.513-1.513.833 0 1.512.679 1.512 1.513 0 .833-.679 1.512-1.512 1.512-.834 0-1.513-.679-1.513-1.512zm6.456 4.174c-.755.756-2.117.812-2.517.812-.398 0-1.761-.056-2.514-.811-.112-.112-.112-.295 0-.407.112-.112.295-.112.407 0 .475.475 1.494.645 2.107.645.616 0 1.633-.17 2.111-.646.112-.112.295-.111.406.001.112.112.112.294-.001.406zm-.119-2.66c-.834 0-1.513-.679-1.513-1.513 0-.833.679-1.512 1.513-1.512.833 0 1.512.679 1.512 1.512 0 .834-.679 1.513-1.512 1.513z'

const X_PATH =
  'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.66l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z'

function BrandIcon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

export function ShareModal({
  url,
  title,
  onClose,
  onShare,
}: {
  url: string
  title: string
  onClose: () => void
  /** Fired when the user actually shares (copies or opens a channel). */
  onShare?: (channel: string) => void
}) {
  const [copied, setCopied] = useState(false)

  const text = `Play "${title}" on GAMESLOP`
  const enc = encodeURIComponent
  const open = (href: string, channel: string) => {
    onShare?.(channel)
    window.open(href, '_blank', 'noopener,noreferrer')
  }

  const copy = async () => {
    await navigator.clipboard.writeText(url)
    onShare?.('copy')
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  return (
    <Modal onClose={onClose} label="Share this game" className="share-modal">
        <h2>Share this slop</h2>
        <p className="auth-modal__sub">Anyone with the link can play it.</p>

        <div className="share-copy">
          <input
            className="text-input"
            readOnly
            value={url}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" className="btn btn--serve" onClick={() => void copy()}>
            {copied ? 'Copied ✓' : 'Copy'}
          </button>
        </div>

        <div className="share-socials">
          <button
            type="button"
            className="share-btn share-btn--reddit"
            onClick={() => open(`https://www.reddit.com/submit?url=${enc(url)}&title=${enc(text)}`, 'reddit')}
          >
            <BrandIcon path={REDDIT_PATH} />
            Reddit
          </button>
          <button
            type="button"
            className="share-btn share-btn--x"
            onClick={() => open(`https://twitter.com/intent/tweet?url=${enc(url)}&text=${enc(text)}`, 'x')}
          >
            <BrandIcon path={X_PATH} />X
          </button>
        </div>
    </Modal>
  )
}
