import { expect, it } from 'vitest'
import { cell, example, shape } from './view'

it('shows a list of records as a table, with nested values last', () => {
  expect(shape('[{"tags":["a"],"title":"x"},{"title":"y","n":1}]')).toEqual({ rows: [{ tags: ['a'], title: 'x' }, { title: 'y', n: 1 }], columns: ['title', 'n', 'tags'], total: 2 })
  expect(shape('{"total":1,"tasks":[{"id":7}]}')).toMatchObject({ rows: [{ id: 7 }], total: 1 })
  expect(shape('{"open":3}')).toMatchObject({ rows: [{ open: 3 }], columns: ['open'] })
})

it('keeps everything else as text', () => {
  expect(shape('hello')).toEqual({ text: 'hello' })
  expect(shape('[]')).toEqual({ text: '[]' })
  expect(shape('[1,2]')).toEqual({ text: '[\n  1,\n  2\n]' })
})

it('shortens long values and fills in required input', () => {
  expect(cell({ a: 1 })).toBe('{"a":1}')
  expect(cell('x'.repeat(500))).toHaveLength(161)
  expect(JSON.parse(example({ properties: { id: { type: 'string' }, n: { type: 'integer', default: 5 }, x: {} }, required: ['id', 'n'] }))).toEqual({ id: '', n: 5 })
  expect(example(undefined)).toBe('{}')
})
