import { memo, useState } from 'react'
import { useT } from '../../i18n'
import { baseName } from './toolSummary'
import type { ChatMediaBlock } from './chatMediaBlocks'

interface Props {
  media: ChatMediaBlock
  onOpenImage?: (url: string) => void
}

// One inline image or video block in an assistant message. Local files load
// through the `meow-media:` protocol (main streams them with range support);
// images click through to the shared full-window lightbox.
export default memo(function ChatMedia({ media, onOpenImage }: Props) {
  const t = useT()
  const [failed, setFailed] = useState(false)

  if (failed) {
    const label = media.alt || (media.path ? baseName(media.path) : t('Image preview'))
    return <div className="chat-media-failed" title={media.path ?? media.url}>{label}</div>
  }

  if (media.mediaKind === 'video') {
    return (
      <div className="chat-media">
        <video
          className="chat-media-video"
          src={media.url}
          controls
          preload="metadata"
          playsInline
          onError={() => setFailed(true)}
        />
      </div>
    )
  }

  return (
    <div className="chat-media">
      <img
        className="chat-media-img"
        src={media.url}
        alt={media.alt || t('Image preview')}
        loading="lazy"
        decoding="async"
        draggable={false}
        onClick={() => onOpenImage?.(media.url)}
        onError={() => setFailed(true)}
      />
    </div>
  )
})
