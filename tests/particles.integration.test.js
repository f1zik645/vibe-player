'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const renderer = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');

test('every particle type has visible styling and supports both movement modes', () => {
  const createParticleMatch = renderer.match(/function createParticle\(type, mode, speed, customImg\) \{[\s\S]*?\n\}/);
  assert.ok(createParticleMatch, 'createParticle should be defined');

  const appended = [];
  const context = {
    PARTICLE_TYPE_LABELS: { none: '', snow: '', rain: '', circle: '', square: '', stardust: '', custom: '' },
    PARTICLE_MODES: new Set(['fall', 'float']),
    document: {
      createElement: () => ({ style: {}, classList: { add() {} } })
    },
    particlesContainer: { appendChild: particle => appended.push(particle) }
  };
  const createParticle = vm.runInNewContext(`${createParticleMatch[0]}; createParticle`, context);
  const types = ['snow', 'rain', 'circle', 'square', 'stardust', 'custom'];

  for (const type of types) {
    for (const mode of ['fall', 'float']) {
      createParticle(type, mode, 5, 'data:image/png;base64,abc');
      const particle = appended.pop();
      assert.match(particle.className, new RegExp(`\\b${type}\\b`));
      assert.equal(particle.style.animationName, mode);
      assert.ok(Number.parseFloat(particle.style.animationDuration) > 0);
      assert.equal(particle.style.animationDirection, mode === 'float' ? 'alternate' : 'normal');
      assert.equal(particle.style.top.endsWith('%'), mode === 'float');
      if (type === 'snow') assert.ok(particle.style.backgroundColor);
      if (type === 'rain') assert.ok(particle.style.background);
      if (type === 'circle') assert.ok(particle.style.border);
      if (type === 'square') assert.ok(particle.style.backgroundColor);
      if (type === 'stardust') assert.ok(particle.style.boxShadow);
      if (type === 'custom') assert.ok(particle.style.backgroundImage);
    }
  }
});

test('particle settings replace only the particle layer and avoid stale delayed spawns', () => {
  const loadParticles = renderer.split('function loadParticles()')[1].split('\nfunction createParticle')[0];

  assert.match(loadParticles, /particlesContainer\.replaceChildren\(\)/);
  assert.doesNotMatch(loadParticles, /setTimeout/);
  assert.match(loadParticles, /currentParticleMode = PARTICLE_MODES\.has\(ps\.mode\) \? ps\.mode : 'fall'/);
});

test('all vibe presets map to configured particles and applying a preset reloads them', () => {
  const configMatch = renderer.match(/const VIBE_PARTICLES = (\{[\s\S]*?\});/);
  assert.ok(configMatch, 'VIBE_PARTICLES should be defined');
  const configs = vm.runInNewContext(`(${configMatch[1]})`);
  const applyVibe = renderer.split('async function applyVibe(vibe, isAuto = false)')[1].split('\nfunction getVibeName')[0];
  const validTypes = new Set(['rain', 'stardust', 'circle', 'square', 'snow']);

  assert.deepEqual(Object.keys(configs).sort(), ['day', 'nature', 'night', 'rain', 'snow', 'storm']);
  for (const config of Object.values(configs)) {
    assert.ok(validTypes.has(config.type));
    assert.ok(config.mode === 'fall' || config.mode === 'float');
  }
  assert.match(applyVibe, /Object\.assign\(getParticleSettings\(\), particleConfig\)/);
  assert.match(applyVibe, /loadParticles\(\)/);
});
