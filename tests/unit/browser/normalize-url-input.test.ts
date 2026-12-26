import { describe, expect, it } from 'vitest'
import { googleSearchUrl, normalizeUrlInput } from '../../../src/renderer/src/components/browser/normalizeUrlInput'

describe('normalizeUrlInput', () => {
  it('defaults bare hosts to https', () => {
    expect(normalizeUrlInput('example.com')).toBe('https://example.com')
    expect(normalizeUrlInput('  example.com/path?q=1  ')).toBe('https://example.com/path?q=1')
  })

  it('defaults loopback hosts to http', () => {
    expect(normalizeUrlInput('localhost:5173/x')).toBe('http://localhost:5173/x')
    expect(normalizeUrlInput('127.0.0.1:3000')).toBe('http://127.0.0.1:3000')
    expect(normalizeUrlInput('[::1]:3000')).toBe('http://[::1]:3000')
    expect(normalizeUrlInput('LOCALHOST:8080')).toBe('http://LOCALHOST:8080')
  })

  it('leaves a full http(s) URL unchanged', () => {
    expect(normalizeUrlInput('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(normalizeUrlInput('http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000/')
  })

  it('searches Google for text that is not an address', () => {
    expect(normalizeUrlInput('two words')).toBe('https://www.google.com/search?q=two%20words')
    for (const text of [
      'cats', 'c++ & c#', 'thời tiết hà nội', 'node.js', '3.14', 'and/or', 'site:github.com',
      'what is example.com', 'fix src/index.ts', 'data: what is it', '1.2.3.999', 'http://'
    ]) {
      expect(normalizeUrlInput(text)).toBe(googleSearchUrl(text))
    }
  })

  it('keeps hosts and local paths as addresses', () => {
    expect(normalizeUrlInput('khong-ton-tai.example')).toBe('https://khong-ton-tai.example')
    expect(normalizeUrlInput('localhost:3000/index.html')).toBe('http://localhost:3000/index.html')
    expect(normalizeUrlInput('example.com/a.html')).toBe('https://example.com/a.html')
    expect(normalizeUrlInput('point.md')).toBe('https://point.md')
    expect(normalizeUrlInput('việt.vn')).toBe('https://việt.vn')
    expect(normalizeUrlInput('C:\\my docs\\a.html')).toBe('C:\\my docs\\a.html')
    expect(normalizeUrlInput('docs/a.html')).toBe('docs/a.html')
  })

  it('rejects empty input and schemes the browser does not open', () => {
    expect(normalizeUrlInput('file:///C:/secret.txt')).toBe('file:///C:/secret.txt')
    expect(normalizeUrlInput('javascript:alert(1)')).toBeNull()
    expect(normalizeUrlInput('ftp://example.com')).toBeNull()
    expect(normalizeUrlInput('')).toBeNull()
    expect(normalizeUrlInput('   ')).toBeNull()
  })
})
