import { test, expect } from 'bun:test'
import { externalHref, linkify, telHref } from '../app/utils/linkify'

test('linkify detects URLs, emails and phone numbers in order', () => {
  const segs = linkify('Apply at www.example.co.bw or email hr@example.co.bw, call +267 71 234 567.')
  expect(segs.filter((s) => s.kind === 'url')).toEqual([
    { kind: 'url', text: 'www.example.co.bw', href: 'https://www.example.co.bw' },
  ])
  expect(segs.filter((s) => s.kind === 'email')).toEqual([
    { kind: 'email', text: 'hr@example.co.bw', href: 'mailto:hr@example.co.bw' },
  ])
  expect(segs.filter((s) => s.kind === 'phone')).toEqual([
    { kind: 'phone', text: '+267 71 234 567', href: 'tel:+26771234567' },
  ])
  expect(segs.map((s) => s.text).join('')).toBe('Apply at www.example.co.bw or email hr@example.co.bw, call +267 71 234 567.')
})

test('linkify handles protocol URLs, trailing punctuation and local numbers', () => {
  expect(linkify('See https://example.com/apply?q=1, then call 071234567.')).toContainEqual({
    kind: 'url', text: 'https://example.com/apply?q=1', href: 'https://example.com/apply?q=1',
  })
  expect(linkify('Call 71234567.')).toContainEqual({
    kind: 'phone', text: '71234567', href: 'tel:71234567',
  })
})

test('a label (url) pair becomes one clean link to the exact URL', () => {
  const exact = 'https://firstrand.wd3.myworkdayjobs.com/FRB/job/Gaborone/Quantitative-Analyst_R55971'
  const text = `Apply online via the FirstRand careers portal: firstrand.wd3.myworkdayjobs.com (${exact})`
  const segs = linkify(text)
  expect(segs).toContainEqual({
    kind: 'url', text: 'firstrand.wd3.myworkdayjobs.com', href: exact,
  })
  expect(segs.map((s) => s.text).join('')).toBe('Apply online via the FirstRand careers portal: firstrand.wd3.myworkdayjobs.com')
  expect(linkify('apply here (https://example.com/jobs/1)')).toContainEqual({
    kind: 'url', text: 'apply here', href: 'https://example.com/jobs/1',
  })
})

test('linkify links bare domains with the right scheme', () => {
  expect(linkify('Apply online via the FirstRand careers portal: firstrand.wd3.myworkdayjobs.com')).toContainEqual({
    kind: 'url',
    text: 'firstrand.wd3.myworkdayjobs.com',
    href: 'https://firstrand.wd3.myworkdayjobs.com',
  })
  expect(linkify('See example.co.bw.')).toContainEqual({
    kind: 'url', text: 'example.co.bw', href: 'https://example.co.bw',
  })
})

test('linkify leaves dates, ids, filenames and plain words alone', () => {
  const text = 'Posted 2024-2025. Ref emp-12345678. Role ID abc71234567def. See main.css and og.jpg.'
  expect(linkify(text)).toEqual([{ kind: 'text', text }])
})

test('external values gain a scheme only when missing', () => {
  expect(externalHref('example.co.bw')).toBe('https://example.co.bw')
  expect(externalHref('https://example.co.bw')).toBe('https://example.co.bw')
  expect(externalHref('mailto:a@b.co')).toBe('mailto:a@b.co')
  expect(externalHref('')).toBe('')
  expect(telHref('+267 (71) 234-567')).toBe('tel:+26771234567')
})
