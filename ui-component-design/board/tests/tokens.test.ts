import {test,expect} from 'vitest'
import tokens from '../tokens.json'
test('palette consists of valid DTCG sRGB components',()=>{for(const token of Object.values(tokens.color)){expect(token.$type).toBe('color');expect(token.$value.components).toHaveLength(3);expect(token.$value.components.every(x=>Number.isFinite(x)&&x>=0&&x<=1)).toBe(true)}})
test('motion and spacing values are finite and nonnegative',()=>{for(const token of [tokens.motion.quick,tokens.spacing.unit])expect(Number.isFinite(token.$value.value)&&token.$value.value>=0).toBe(true)})
