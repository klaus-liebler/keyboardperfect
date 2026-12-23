# Datei: (Anzeigename, Gruppe, Tempo in Schlägen je Minute)
T = {k: v for k, v in (l.split('|', 1) for l in '''
50srock|50er Rock|Rock & Pop|138
60srock|60er Rock|Rock & Pop|132
68march|Marsch 6/8|Marsch & Volksmusik|330
68swing|Swing 6/8|Swing & Jazz|300
8beat|8-Beat|Rock & Pop|112
afro-cuban|Afro-Cuban|Latin|120
ballad|Ballade|Balladen|76
ballad128|Ballade 12/8|Balladen|72
ballad68|Ballade 6/8|Balladen|180
basicrock|Basic Rock|Rock & Pop|120
bebop|Bebop|Swing & Jazz|200
beguine|Beguine|Latin|116
bigband|Big Band|Swing & Jazz|150
bluefolk|Blue Folk|Country & Folk|104
bluegrass|Bluegrass|Country & Folk|200
blues|Blues|Blues|100
blues128|Blues 12/8|Blues|72
blues68|Blues 6/8|Blues|200
boggiewoggie|Boogie-Woogie|Blues|160
bolero|Bolero|Latin|92
boneym|Disco 70er|Rock & Pop|120
bossanova|Bossa Nova|Latin|132
broadway|Broadway|Schlager & Show|130
broadwaywaltz|Broadway-Walzer|Walzer|150
bubblerock|Bubblegum Rock|Rock & Pop|126
bvfunk|Funk|Rock & Pop|104
bwmarch|Blasmarsch|Marsch & Volksmusik|116
calypso|Calypso|Latin|150
chacha|Cha-Cha-Cha|Latin|120
charleston|Charleston|Schlager & Show|210
countryblues|Country Blues|Country & Folk|104
countryswing|Country Swing|Country & Folk|140
countrywaltz|Country-Walzer|Walzer|116
cubanguitar|Kubanische Gitarre|Latin|116
descendingjazz|Descending Jazz|Swing & Jazz|126
desert|Desert|Rock & Pop|100
dixie|Dixieland|Swing & Jazz|190
dixiemarch|Dixie-Marsch|Marsch & Volksmusik|180
dsoul|Soul|Rock & Pop|104
easyswing|Easy Swing|Swing & Jazz|124
evansish|Piano-Trio-Jazz|Swing & Jazz|120
fastblues|Schneller Blues|Blues|160
fastjazzwaltz|Schneller Jazz-Walzer|Walzer|190
fastswing|Schneller Swing|Swing & Jazz|210
fastwaltz|Schneller Walzer|Walzer|180
folk|Folk|Country & Folk|116
folkballad|Folk-Ballade|Balladen|84
folkrock|Folk Rock|Rock & Pop|116
folkyjazz|Folk Jazz|Swing & Jazz|116
foxtrot|Foxtrott|Schlager & Show|132
frenchwaltz|Musette-Walzer|Walzer|180
guitarballad|Gitarren-Ballade|Balladen|80
gypsyjazz|Gypsy Jazz|Swing & Jazz|190
hillcountry|Hill Country|Country & Folk|120
hymn|Hymne|Balladen|84
jazzcombo|Jazz-Combo|Swing & Jazz|132
jazzguitar|Jazz-Gitarre|Swing & Jazz|120
jazzrhumba|Jazz-Rumba|Latin|116
jazzrock|Jazz Rock|Rock & Pop|112
jazzwaltz|Jazz-Walzer|Walzer|144
jive|Jive|Schlager & Show|168
latinwaltz|Latin-Walzer|Walzer|126
lfusion|Latin Fusion|Latin|112
lighttango|Leichter Tango|Latin|120
lullaby|Wiegenlied|Balladen|80
mambo|Mambo|Latin|180
march|Marsch|Marsch & Volksmusik|116
mellowjazz|Mellow Jazz|Swing & Jazz|100
merengue|Merengue|Latin|126
modernjazz|Modern Jazz|Swing & Jazz|140
modernjazzwaltz|Moderner Jazz-Walzer|Walzer|144
nitejazz|Night Jazz|Swing & Jazz|92
pianoballad|Klavier-Ballade|Balladen|76
polka|Polka (MMA)|Marsch & Volksmusik|230
popballad|Pop-Ballade|Balladen|76
popspiritual|Pop Spiritual|Balladen|96
quickstep|Quickstep|Schlager & Show|200
ragtime|Ragtime|Swing & Jazz|160
rb|Rhythm & Blues|Blues|108
rb-ballad|R&B-Ballade|Balladen|72
rhumba|Rumba|Latin|108
rock-128|Rock 12/8|Rock & Pop|84
rockballad|Rock-Ballade|Balladen|76
rockwaltz|Rock-Walzer|Walzer|132
salsa|Salsa|Latin|184
samba|Samba|Latin|200
showtune|Showtune|Schlager & Show|140
shuffleboggie|Shuffle Boogie|Blues|132
ska|Ska|Rock & Pop|140
slowblues|Langsamer Blues|Blues|66
slowbolero|Langsamer Bolero|Latin|76
slowbroadway|Langsamer Broadway|Schlager & Show|84
slowcountry|Langsamer Country|Country & Folk|84
slowjazz|Langsamer Jazz|Swing & Jazz|72
slowspiritual|Langsames Spiritual|Balladen|72
softrock|Soft Rock|Rock & Pop|96
softshoe|Softshoe|Schlager & Show|104
son|Son Cubano|Latin|160
spiritual|Spiritual|Balladen|96
stringballad|Streicher-Ballade|Balladen|72
strut|Strut|Swing & Jazz|116
swing|Swing (MMA)|Swing & Jazz|140
tango|Tango|Latin|124
trance|Trance|Rock & Pop|138
twist|Twist|Rock & Pop|160
vienesewaltz|Wiener Walzer|Walzer|174
waltz|Walzer (MMA)|Walzer|110
westernswing|Western Swing|Country & Folk|150
zydeco|Zydeco|Country & Folk|180
'''.strip().splitlines())}
