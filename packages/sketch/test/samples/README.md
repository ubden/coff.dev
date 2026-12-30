# Sample programs

Each `.txt` holds what the program next to it prints when a real C++ compiler (g++ 13, `int` with 32 bits, plain `char` without a sign) builds it with a small stand-in for `Serial` and `String`. `loop()` runs three times there. The programs `numbers-*.ino` were written by a random generator. `built-on.ino` tries classes that are built on others, with everything that happens when objects come and go; `own-signs.ino` signs like `+` for own classes, copies, namespaces, unions and bits; `templates.ino` templates, `packs.ino` those that take any number of types; `nested.ino` and `pieces.ino` many smaller things that larger sketches use. `containers-*.ino` use `std::vector`, `std::map` and the other containers, `std::sort` and its relatives, `std::unique_ptr` and `std::string`.

The interpreter has to print the same.
