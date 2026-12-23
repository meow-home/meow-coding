import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Save, Check, Code, Eye, FoldVertical, UnfoldVertical } from '../icons'
import CodeMirror, { Extension } from '@uiw/react-codemirror'
import { oneDark } from '@codemirror/theme-one-dark'
import { foldAll, unfoldAll } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'

import { imageMimeType } from '@shared/image'
import MarkdownText from '../chat/MarkdownText'
import { baseName, relativePath } from '../files/file-path'
import { openFilePreview } from '../preview/open-preview'
import PaneToolbar from '../pane/PaneToolbar'
import type { FileBuffer } from '../pane/file-buffers'
import type { FileView } from '../pane/pane-tabs'
import { useT } from '../../i18n'

interface Props {
  path: string
  root: string
  /** False while the host keeps this file mounted behind another tab: Ctrl+S must not save it. */
  active?: boolean
  /** Markdown only: the rendered document, or the editable source. Code and images have one view. */
  view: FileView
  onViewChange?: (view: FileView) => void
  /** The working and saved text kept above the pane; absent until the file has been read from disk. */
  buffer?: FileBuffer
  onBufferChange: (buffer: FileBuffer) => void
  /** Extra editor extensions (the send-line gutter). */
  extraExtensions?: Extension[]
  /** Session that opened this file; markdown links open as file tabs of that session. */
  agentId?: string | null
}

function getLanguageExtension(ext: string): Extension[] {
  switch (ext.toLowerCase()) {
    case 'js':
    case 'jsx':
    case 'ts':
    case 'tsx':
      return [javascript({ jsx: true, typescript: true })]
    case 'json':
      return [json()]
    case 'html':
    case 'htm':
    case 'svg':
    case 'xml':
      return [html()]
    case 'css':
    case 'scss':
    case 'less':
      return [css()]
    case 'md':
    case 'markdown':
      return [markdown()]
    case 'py':
      return [python()]
    default:
      return []
  }
}

// One Dark paints light tokens; on a white canvas (the macOS skin) they read as
// washed out, so light skins that paint a white editor get CodeMirror's light
// theme instead. The other light palettes keep One Dark on purpose.
const LIGHT_EDITOR_THEMES = new Set(['macos', 'bento-light'])

function currentEditorTheme(): 'light' | Extension {
  try {
    return LIGHT_EDITOR_THEMES.has(document.documentElement.getAttribute('data-theme') ?? '') ? 'light' : oneDark
  } catch {
    return oneDark
  }
}

// Toolbar + body of a file tab. The text is owned by the buffer map (`onBufferChange`), so unmounting the
// editor on a tab switch never drops an edit.
export default function FileContentView({
  path: filePath, root, active = true, view, onViewChange, buffer, onBufferChange, extraExtensions, agentId = null
}: Props) {
  const t = useT()
  const [error, setError] = useState<string | null>(null)
  const [image, setImage] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [folded, setFolded] = useState(false)
  const [editorTheme, setEditorTheme] = useState<'light' | Extension>(currentEditorTheme)
  const editorRef = useRef<EditorView | null>(null)

  // Follow the app theme: switching skins repaints the open editor's tokens.
  useEffect(() => {
    const observer = new MutationObserver(() => setEditorTheme(currentEditorTheme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])
  const hasBuffer = buffer !== undefined
  const onBufferChangeRef = useRef(onBufferChange)
  onBufferChangeRef.current = onBufferChange

  const ext = filePath.toLowerCase().split('.').pop() ?? ''
  const isImage = imageMimeType(ext) !== null
  const isMarkdown = !isImage && (ext === 'md' || ext === 'markdown')
  const content = buffer?.content ?? null
  const showsEditor = !isImage && !error && content !== null && !(isMarkdown && view === 'rendered')

  const extensions = useMemo(
    () => (extraExtensions ? [...getLanguageExtension(ext), ...extraExtensions] : getLanguageExtension(ext)),
    [ext, extraExtensions]
  )

  useEffect(() => {
    let alive = true
    if (isImage) {
      window.api.getFileImage(filePath)
        .then(r => { if (alive) setImage(r.dataUrl) })
        .catch((e: unknown) => {
          if (alive) setError(e instanceof Error ? e.message : String(e))
        })
      return () => { alive = false }
    }
    if (hasBuffer) return
    window.api.getFileContent(filePath)
      .then(r => {
        if (alive) onBufferChangeRef.current({ content: r.content, saved: r.content })
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
    return () => { alive = false }
  }, [filePath, isImage, hasBuffer])

  const isDirty = buffer !== undefined && buffer.content !== buffer.saved

  const save = useCallback(async () => {
    if (!buffer || buffer.content === buffer.saved || isSaving) return
    const text = buffer.content
    setIsSaving(true)
    setError(null)
    try {
      const res = await window.api.saveFileContent(filePath, text)
      if (!res.ok) {
        setError(res.error || t('Failed to save file'))
      } else {
        onBufferChangeRef.current({ content: text, saved: text })
        setJustSaved(true)
        setTimeout(() => setJustSaved(false), 2000)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsSaving(false)
    }
  }, [buffer, isSaving, filePath])

  useEffect(() => {
    if (!active || !showsEditor) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [save, active, showsEditor])

  const openLinkedFile = useCallback((p: string) => {
    void openFilePreview({ path: p, root, agentId: agentId ?? undefined })
  }, [root, agentId])

  return (
    <>
      <PaneToolbar>
        <span className="viewer-path" title={filePath}>{relativePath(root, filePath)}</span>
        <div className="viewer-actions">
          {isMarkdown && (
            <button
              className="btn small viewer-view-toggle"
              title={view === 'rendered' ? t('Show source') : t('Show rendered preview')}
              onClick={() => onViewChange?.(view === 'rendered' ? 'source' : 'rendered')}
            >
              {view === 'rendered' ? (
                <>
                  <Code size={12} aria-hidden="true" />
                  <span>{t('Source')}</span>
                </>
              ) : (
                <>
                  <Eye size={12} aria-hidden="true" />
                  <span>{t('Rendered')}</span>
                </>
              )}
            </button>
          )}
          {showsEditor && (
            <button
              className="icon-btn"
              title={folded ? t('Unfold all') : t('Fold all')}
              aria-label={folded ? t('Unfold all') : t('Fold all')}
              onClick={() => {
                const editor = editorRef.current
                if (!editor) return
                if (folded) unfoldAll(editor)
                else foldAll(editor)
                setFolded(v => !v)
              }}
            >
              {folded
                ? <UnfoldVertical size={14} aria-hidden="true" />
                : <FoldVertical size={14} aria-hidden="true" />}
            </button>
          )}
          {showsEditor && (
            <button
              className={`btn small ${isDirty ? 'primary' : ''}`}
              onClick={() => void save()}
              disabled={!isDirty || isSaving}
              title={t('Save changes (Ctrl+S)')}
            >
              {justSaved ? (
                <>
                  <Check size={12} className="text-green" />
                  <span>{t('Saved')}</span>
                </>
              ) : (
                <>
                  {isDirty && <span className="viewer-dirty-dot" />}
                  <Save size={12} />
                  <span>{isSaving ? t('Saving...') : t('Save')}</span>
                </>
              )}
            </button>
          )}
        </div>
      </PaneToolbar>

      <div className={`viewer-body${isImage ? ' viewer-body--image' : ''}`}>
        {isImage ? (
          error ? (
            <div className="viewer-image-error">
              <span>{error}</span>
              <button className="btn small" onClick={() => void window.api.openFileWithSystem(filePath)}>
                {t('Open with OS app')}
              </button>
            </div>
          ) : image === null ? (
            <div className="viewer-loading">{t('Loading…')}</div>
          ) : (
            <img className="viewer-image" src={image} alt={baseName(filePath)} />
          )
        ) : error && content === null ? (
          <div className="viewer-error">
            <span>{error}</span>
            <button className="btn small" onClick={() => void window.api.openFileWithSystem(filePath)}>
              {t('Open with OS app')}
            </button>
          </div>
        ) : content === null ? (
          <div className="viewer-loading">{t('Loading…')}</div>
        ) : isMarkdown && view === 'rendered' ? (
          <div className="viewer-md"><MarkdownText text={content} onOpenFile={openLinkedFile} /></div>
        ) : (
          <>
            {error && (
              <div className="terminal-error-bar" role="alert">
                <span className="terminal-error-text">{error}</span>
              </div>
            )}
            <CodeMirror
              value={content}
              height="100%"
              theme={editorTheme}
              extensions={extensions}
              onCreateEditor={editor => { editorRef.current = editor }}
              onChange={(val) => onBufferChangeRef.current({ content: val, saved: buffer?.saved ?? val })}
              basicSetup={{
                lineNumbers: true,
                foldGutter: true,
                dropCursor: true,
                allowMultipleSelections: true,
                indentOnInput: true,
                bracketMatching: true,
                closeBrackets: true,
                autocompletion: true,
                highlightActiveLine: true,
                highlightSelectionMatches: true,
                tabSize: 2,
              }}
            />
          </>
        )}
      </div>
    </>
  )
}
