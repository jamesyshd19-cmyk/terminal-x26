import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editIntent } from '../shared/edit-intent.js';

const TOPICS = [
  'how do I change a tyre',
  'why do leaves change colour',
  'how to make bread',
  'what moves the tides',
  'the background of the French Revolution',
  'how arrows are made',
  'move fast and break things',
  'what is a brand',
  'why is the sky blue',
  'the picture of Dorian Gray',
  'how to draw a horse',
  'add value for customers',
  'focus groups in marketing',
  "make America's economy",
  'background checks',
  'the bigger picture',
  'text messaging in the 90s',
  'how to remove a stain',
  'What is marketing?',
  // more that begin with a command verb or name slide furniture
  'make a slide about dinosaurs',
  'add a slide on photosynthesis',
  'change management in large companies',
  'draw a line graph of sales',
  'make it in Hollywood',
  'move it or lose it',
  'set theory',
  'turn the other cheek',
  'the title of the first novel',
  'give me an example of that',
  'explain it more simply',
  'now for experts',
  'so what is the actual point of an MCP?',
  'bring your own device policies',
  'blur in photography',
  'box office records',
  'arrows in medieval warfare',
  'picture a lemonade stand',
  'the colour of the sky',
  '',
];

const COMMANDS = [
  ['change the background to white', { args: { background: 'white' } }],
  ['Change the background to white.', { args: { background: 'white' } }],
  ['make the background blue', { args: { background: 'blue' } }],
  ['can you make the background a picture of mountains', { args: { background_image: 'mountains' } }],
  ['set the background to dark green', { args: { background: 'dark green' } }],
  ['Please turn the background into a photo of a rainy street, thanks', { args: { background_image: 'a rainy street' } }],
  ['change the background colour to navy', { args: { background: 'navy' } }],
  ['change the colour of the background to light grey', { args: { background: 'light grey' } }],
  ['give it a black background', { args: { background: 'black' } }],
  ['make the slide white', { args: { background: 'white' } }],
  ['change the background', { unclear: true, about: 'background' }],
  ['move the text to the center', { args: { text_align: 'center', text_position: 'middle' } }],
  ['move the text into the centre', { args: { text_align: 'center', text_position: 'middle' } }],
  ['put the text in the middle', { args: { text_align: 'center', text_position: 'middle' } }],
  ['center the title', { args: { text_align: 'center', text_part: 'headline' } }],
  ['centre the text', { args: { text_align: 'center' } }],
  ['align the body to the right', { args: { text_align: 'right', text_part: 'body' } }],
  ['move the text to the bottom', { args: { text_position: 'bottom' } }],
  ['okay, now move the headline to the left', { args: { text_align: 'left', text_part: 'headline' } }],
  ['make the text bigger', { unclear: true, about: 'text' }],
  ['change the font', { unclear: true, about: 'text' }],
  ['make the image bigger', { args: { image_size: 'bigger' } }],
  ['move the image to the center and make it bigger', { args: { image_position: 'center', image_size: 'bigger' } }],
  ['make the picture smaller and put it on the left', { args: { image_position: 'left', image_size: 'smaller' } }],
  ['put the photo on the right', { args: { image_position: 'right' } }],
  ['remove the image', { unclear: true, about: 'image' }],
  ['blur out everything except people who need it', { args: { focus: 'people who need it' } }],
  ['blur everything but the word discover', { args: { focus: 'discover' } }],
  ['just focus on the word discover', { args: { focus: 'discover' } }],
  ['unblur it', { args: { focus: 'none' } }],
  ['remove the blur', { args: { focus: 'none' } }],
  ['make an arrow', { unclear: true, about: 'arrow' }],
  ['add an arrow pointing to discover', { unclear: true, about: 'arrow' }],
  ['draw an arrow from the picture to the title', { unclear: true, about: 'arrow' }],
  ['draw a box around the title', { unclear: true, about: 'slide' }],
  ['add a circle', { unclear: true, about: 'slide' }],
  ['make it bigger', { args: { image_size: 'bigger' } }],
  ['make it a bit smaller', { args: { image_size: 'smaller' } }],
  ['move it to the left', { args: { image_position: 'left' } }],
  ['delete the slide', { unclear: true, about: 'slide' }],
];

test('real topics are never taken for a command', () => {
  for (const topic of TOPICS) assert.equal(editIntent(topic), null, topic);
});

test('commands about the slide are caught, with the right adjust_slide arguments', () => {
  for (const [said, expected] of COMMANDS) assert.deepEqual(editIntent(said), expected, said);
});

test('anything that is not text is not a command', () => {
  for (const value of [undefined, null, 7, {}, []]) assert.equal(editIntent(value), null);
});
