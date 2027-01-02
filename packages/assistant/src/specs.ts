import { CHIP_WISH } from './chip.ts';
import type { Schema } from './schema.ts';

/** A tool as a model sees it. */
export interface Spec<Name extends string = string> {
  name: Name;
  title: string;
  description: string;
  inputSchema: Schema & { type: 'object'; properties: Record<string, Schema>; additionalProperties: false };
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: false };
}

/** Tools that exist twice: for circuits in files (the server for Claude Code and Codex) and for the circuit on the desk (the chat). */
export type SharedName = 'find_parts' | 'describe_part' | 'read_circuit' | 'write_circuit' | 'write_chip' | 'check_circuit' | 'run_circuit' | 'find_examples' | 'explain_error' | 'list_libraries';

export const LOOKS = { readOnlyHint: true, openWorldHint: false } as const;
export const WRITES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

/** A circuit to look at, in the folder of the server or on the desk. */
export const FILE: Schema = { type: 'string', description: 'Path of a circuit inside the folder of the server: a .coff file or a diagram.json of Wokwi. `example:<id>` opens an example.' };
const DESK_FILE: Schema = { type: 'string', description: 'Leave it out for the circuit on the desk. `example:<id>` looks at an example instead.' };

const STEP: Schema = {
  type: 'object',
  description:
    'One step of a test. "hold": what hands do from now on, by part: true presses or flips, false lets go, 0 to 1 turns a knob or lights up an LDR, {"celsius": 30} or {"lux": 5} changes what is around a sensor; describe_part tells what a part understands. {"touched": ["GPIO4"]} on a board puts a finger on a pin whose program feels for one; {"fingers": [1, 3]} holds several pads of a touch module; {"warm": true} skips the time a gas or motion sensor needs to warm up; {"stopped": true}, {"paused": true} or {"unplugged": true} on a board does that to it alone while the others go on. "clock": "2027-03-14T09:30:00Z" in the first step is the time that the internet and satellites tell. "send": typed into the serial window. "run": seconds that go by. "until": texts; the step ends as soon as the program has printed them in this order, and "run" is the longest time to wait. After that: "said"/"unsaid": texts the program did or did not print since the last step; "typed": what a board that is a USB or Bluetooth keyboard wrote on the computer, or keys such as "Ctrl+C" and "Volume up"; "pointer": {"x": [least, most], "left": [1, 1]}: where a board that is a mouse moved the pointer on 1280 x 720 dots and how often it clicked; "lit": {"led": true, "strip.0": "#ff0000"}; "volts", "milliamps", "hertz": {"uno.D9": [least, most]}; "reads": {"uno.A4": "0x27 W ACK"}: what can be read off the edges of an I2C, SPI, serial, one-wire or NeoPixel line, "climbs": microseconds in which a line with a pull-up resistor rises; "lasts": {"battery": [least, most]} in hours; "degrees", "rpm", "sounds" (Hz or false): {"motor": [least, most]}; "pulled": {"relay": true}: the coil of a relay or solenoid pulls; "shows": text on a display, "hides": text that must not stand there; "shown": {"clock": "12:34"} for digits made of bars, or the rows of a field of lights from the top, {"matrix": ["#..#", ".##."]}; "changed": displays with another picture than before. "visit": {"address": "http://192.168.4.1/", "network": "Lamp", "password": "12345678"}: a phone joins the network (without one the WiFi at home) and opens the page, and "page" is text on it. Without "address" it only joins the network. "bluetooth": {"connect": "Lamp", "hear": "2a19", "write": {"2a56": 1}}: a phone connects to the Bluetooth LE device of this name and stays connected, "leave": true ends that, "away": metres to the phone, "beacon": true lets the phone call out as "Phone"; "values": {"2a19": [least, most]} or a text is what stands in a value then. "noted": words of a warning that belongs there.',
};

/** Longer than any name. A search for one of a million letters would hold up the page. */
const WORD: Schema = { type: 'string', maxLength: 200 };

/** What a change to a circuit may name. */
export const WISH: Record<string, Schema> = {
  name: { ...WORD, description: 'Title of the project' },
  parts: {
    type: 'object',
    additionalProperties: {
      anyOf: [
        WORD,
        {
          type: 'object',
          properties: {
            part: WORD, name: WORD, props: { type: 'object' }, program: { type: 'string', maxLength: 200_000 }, files: { type: 'object', additionalProperties: { anyOf: [{ type: 'string', maxLength: 200_000 }, { type: 'null' }] }, description: 'Further files of the program by their names, such as {"Lamp.h": "..."}. null takes one away' }, language: { enum: ['arduino', 'python', 'assembly'], description: 'assembly only for boards with an AVR chip, as avr-as reads it' },
            at: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'Millimetres on the desk' }, rot: { enum: [0, 90, 180, 270] },
            seat: { ...WORD, description: 'Hole of a breadboard for the first leg, such as bb.e10' },
          },
          additionalProperties: false,
        },
      ],
    },
  },
  wires: { type: 'array', items: { type: 'array', items: WORD, minItems: 2, maxItems: 3 }, description: 'Each one [from, to] or [from, to, color]' },
  remove: { type: 'array', items: WORD, description: 'Parts to take away, with their wires' },
  cut: { type: 'array', items: { type: 'array', items: WORD, minItems: 2, maxItems: 2 }, description: 'Wires to take away' },
};

const HOW_TO_WRITE =
  'What is not named stays as it is. "parts": {"uno": "arduino/uno-r3", "r1": {"part": "generic/resistor", "props": {"ohms": 220}}, "led": "generic/led-5mm"}; a part that is there already can get other props, another name or program. "wires": [["uno.13", "r1.1"], ["r1.2", "led.A"], ["led.K", "uno.GND"]]. "program": Arduino C++ or, with "language": "python", MicroPython; on a Raspberry Pi (not the Pico) always Python 3; "files" holds its other files. A place on the desk is found by itself.';

/** The shared tools. Only what is said about files differs between the two places. */
export function specsFor(place: 'files' | 'desk'): { [Name in SharedName]: Spec<Name> } {
  const files = place === 'files';
  const tool = <Name extends SharedName>(name: Name, title: string, description: string, properties: Record<string, Schema>, required: string[] = [], annotations: Spec['annotations'] = LOOKS): Spec<Name> => ({
    name,
    title,
    description,
    inputSchema: { type: 'object', properties, ...(required.length && { required }), additionalProperties: false },
    annotations,
  });
  const circuit = { file: files ? FILE : DESK_FILE };
  const needed = files ? ['file'] : [];
  return {
    find_parts: tool(
      'find_parts',
      'Search the catalogue',
      'Finds boards and parts by name, model, chip or purpose, in English or Turkish. Gives their ids, which the other tools need.',
      { words: { ...WORD, description: 'For example "temperature sensor", "HC-SR04" or "esp32 display"' }, kind: { enum: ['board', 'part'] }, limit: { type: 'integer', minimum: 1, maximum: 100, default: 15 } },
      ['words'],
    ),
    describe_part: tool(
      'describe_part',
      'Pins and limits of a part',
      'Everything needed to wire a board or part right: pins and what they can do, limits with their conditions, settings, what can change around a sensor, and how to connect it. The values come from the documents of the makers.',
      { id: { ...WORD, description: 'For example arduino/uno-r3' } },
      ['id'],
    ),
    read_circuit: tool('read_circuit', 'Read a circuit', 'Tells a circuit in words: its parts with their short names, every connection, what the check found, and the programs.', circuit, needed),
    write_circuit: tool(
      'write_circuit',
      'Build or change a circuit',
      files
        ? `Makes a new .coff file or changes one, and checks the connections. ${HOW_TO_WRITE} If something is wrong with the request, nothing is written.`
        : `Changes the circuit on the desk in front of the person, and checks the connections. ${HOW_TO_WRITE} If something is wrong with the request, nothing is changed.`,
      { ...(files && { file: { type: 'string', description: 'A .coff file inside the folder of the server' } }), ...WISH },
      needed,
      WRITES,
    ),
    write_chip: tool(
      'write_chip',
      'Make or change a chip',
      `${files ? 'Puts a chip that is not in the catalogue into a .coff file, or changes one there' : 'Gives the project a chip that is not in the catalogue, or changes one that it has'}: its pins, its look and a program in C that says how it behaves. After that write_circuit takes it as the part "own/<name>". If something is wrong, nothing is ${files ? 'written' : 'changed'} and the answer names the line.`,
      { ...(files && { file: { type: 'string', description: 'A .coff file inside the folder of the server' } }), ...CHIP_WISH },
      [...needed, 'name'],
      WRITES,
    ),
    check_circuit: tool('check_circuit', 'Check the connections', 'Looks for wiring mistakes without running anything: missing resistors, wrong voltage, shorted supplies, pins that cannot do what is asked of them.', circuit, needed),
    run_circuit: tool(
      'run_circuit',
      'Run a circuit and its programs',
      'Switches the power on in the simulation, runs the programs and tells what happened: text on the serial port, lights, displays (as pictures), sounds, motors, overloaded parts and errors in the program with their line. Every call starts from the beginning. With "steps" it presses buttons, changes what is around sensors and checks what should happen.',
      {
        ...circuit,
        seconds: { type: 'number', minimum: 0, maximum: 120, description: 'How long it runs: 1 without steps; with steps this comes after the last one and is 0' },
        steps: { type: 'array', items: STEP },
        send: { type: 'string', description: 'Typed into the serial window at the start' },
        measure: { type: 'array', items: WORD, description: 'Pins to measure, such as uno.D9: volts, current and how often it switches' },
      },
      needed,
    ),
    find_examples: tool('find_examples', 'Search the examples', 'Finds finished circuits with programs. `example:<id>` as a file opens one in the other tools. Without words it lists all of them.', { words: WORD }),
    explain_error: tool('explain_error', 'Explain an error message', 'Looks up a message of the compiler, the upload or the running board in the fault dictionary: what it means and what to do.', { message: { type: 'string' } }, ['message']),
    list_libraries: tool('list_libraries', 'Libraries for programs', 'The libraries that are built in, with the headers or MicroPython modules that a program writes to use them, what they are for and which boards have them, and the boards that run programs. With words only the libraries that have them. A Raspberry Pi has the libraries of Python instead: RPi.GPIO, gpiozero, smbus2, spidev, serial and those of Adafruit Blinka.', { words: { ...WORD, description: 'What it should be for, such as "temperature" or "stepper"' } }),
  };
}
