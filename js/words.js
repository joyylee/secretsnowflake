// 2048 short, friendly English words, so each suggested word adds 11 bits: 4 words give 2^44 passcodes
// (rooms-design/proposal-B.md:47), 6 give 2^66. Of the sound-alike pairs found in review
// (T-05 R2, e.g. aisle/isle) only one word is kept, so a code read aloud is less ambiguous.
// No DOM, no Firebase.
export const WORDS = `
abacus abbey able acorn acre active actor adapt add adder admire adobe adore advise agate agent agile agree
aim airy aisle alarm album alcove alder alert alley allow almond aloe alpaca alpine amber amble amigo amulet
amused anchor ancient angel angle anise ankle answer ant antler anvil apex appear applaud apple apricot apron
apt aqua arbor arcade arch archer arctic arena argyle aria armada armor aroma arrive arrow artful artist ashen
ask aspen aster atlas atom attic attire auburn aurora autumn avenue avocado awake award aware axis axle azure
baby backpack bacon badge badger bagel bagpipe bake baker bakery balance balcony bale ball ballad ballet
balloon balmy bamboo banana band bandana banjo bank banner banquet baobab barge barista barley barn barnacle
barrel basalt basil basin bask basket bath bathe baton bauble bay bayou bazaar beach beacon bead beagle beak
beam bean beanbag beanie bear beard beaver bed bedrock bee beehive beet begin belfry believe bell bellhop belt
beluga bench bend bento beret berry berth bicycle bijou bingo birch bird biscuit bison bistro bivouac blanket
blaze blend blender blimp blink blizzard bloom blossom blot blouse blue bluebell bluejay blush boa boast boat
bobcat bobsled bodega bog bold bolero bolt bonbon bonfire bongo bonnet bonsai bonus boogie book boombox boot
bootcamp border borscht bottle boulder bounce bouncy bouquet bow bowl box boxer bracelet bracket braid brainy
branch brass brave bravo bread breeze brew brick bridge brief bright brim bring brioche brisk brisket broad
broccoli brook broom broth brother brownie brush bubble bubbly bucket buckle bud buddy buffalo buffet buggy
bugle build bulb bulldog bumper bumpy bun bundle bungalow bunny bunting burger burlap burrito burrow burst
bush bustle busy butter button buy buzzard cabana cabbage cabin cable cactus caddy cadence cadet cafe cairn
cake calf calico call calm calypso cambric camel cameo camera camp canal canary candid candle candy canoe
canopy canteen canvas canyon capable cape caper capsule captain caramel card cardigan careful cargo caribou
carnival carol carousel carpet carrot carry cart carton carve cashew cassava castle casual cat catalog catch
catnip cauldron cave cavern caviar cayenne cedar celery celesta celeste cello ceramic cereal chai chair chalet
chalk challah chamber chamois champ chant chapel chapter charade charcoal charm charter chase chat cheeky
cheer cheery cheese cheetah chef cherry cherub chess chest chestnut chew chick chickpea chiffon chili chime
chimney chin chino chip chipmunk chipper chirp chive choir choose chop chorus chowder chutney cider cinder
cinema cinnamon circle circus citadel citrus city clam clamor clap clarinet clasp classic clay clean clear
clever cliff climb cling clipper cloak clock cloud cloudy clove clover clown clumsy coach coast coastal
coaster coat cobalt cobble cobbler cobweb cockatoo cocoa coconut cocoon cod codex coffee coin collar collect
colt column comb comet comic comma compass conch condor cone confetti contour cook cookbook cookie cool copper
copy coral corduroy cork corn cornet corral cosmic cosmos costume cottage cotton couch cougar count cousin
cove cover cowbell cowboy coyote cozy crab cracker cradle crafty crane crate crater crawdad crawl crayon cream
creamy create creature creek crescent crest cricket crisp crochet crocus croquet cross crouton crow crown
cruise crumb crumble crumpet crunchy crust crystal cubby cube cucumber cuddle cuddly cumin cup cupboard
cupcake cupola curio curious curl curly curry curtain cushion custard cute cycle cyclone cymbal cypress dabble
dahlia dainty daisy damp dance dancer dandy dangle dapper daring dart dash dawn daybreak dazzle dazzling debut
decade decide deco decoy deep deer deliver delta den denim dense depot desert design desk dessert dew dewy
diamond diary diesel dig dill dime dimple dine diner dingo dinner dinosaur dipper disco ditto dive dizzy dock
doctor dog doghouse doll dollop dolphin domino donkey donut doodle door doorbell dorm dormouse dough dove
downhill dragon drawer dream dreamy dress drift drink drive drizzle drop drum dry duck duet duffel dugout
dulcimer dumpling dune dusk dust dusty dynamo eager eagle early earmuff earn earring earth earthy ease easel
easy eat echo eclair eclipse edge eel egg eggnog eggplant eider elated elbow electric elegant elf elixir elk
elm ember emblem embrace emerald emoji emu enamel encore engine enjoy enter envelope epic equator era ermine
escape espresso estate evening exotic expert explore fable fair fajita falcon famous fancy fanfare farm
fast fawn fearless feast feather fence fennel fern fernery ferret ferry festival festive fetch fez fiddle
field fierce fiesta fig figurine filament filbert finale finch find fine fire firefly firm fish fit fix fizzy
fjord flag flagpole flake flame flamingo flannel flap flapjack flask flat fleece flick flicker flint flipper
float flock floss flotilla flow flower fluffy flurry flute fly flying foam fog fold folder folklore follow
fond fondue foothill footpath forage forest forge forgive fork fortune fossil fountain fox foxglove foyer
frame frappe freckle freesia fresco fresh friendly fringe frisbee fritter frog frolic frost frosting frosty
frozen fruit fuchsia fudge full funnel funny furnace fuzzy gadget galaxy gallery galley gallon gallop gander
garage garden gardenia gargoyle garland garlic garnet gate gather gauze gazebo gazelle gecko gelatin gelato
gem genie gentle geode geyser gherkin giant giddy gifted giggle gimbal ginger gingham ginseng giraffe give
glacier glad glade glass gleaming glide glider glimmer glitter globe gloss glossy glove glow glowing gnocchi
gnome goat goblet goblin goggles gold golden golf gondola gong good goose gopher gorilla goulash gourd gown
graceful grain grand grandma grandpa granite granola grape grass gravel gravy great green greenery griddle
griffin grin grits groovy grotto grove grow guava guess guide guitar gull gumball gumbo gumdrop gust gypsum
gyro hacienda haiku halibut hallway halo hamlet hammock hamper hamster handbag handcart handy hangar happy
harbor hardy harmony harp harvest hasty hat hatch haven hawk haystack hazel hazelnut headband heart hearth
hearty heather hedge heirloom helix helmet helpful hemlock hen herb heron hickory hidden highland highway hike
hill hilltop hippo hive hobby hockey hold hollow holly honest honey honeybee honeydew hood hoof hook hop hope
hopeful horizon horn hornet horse hostel hotdog hotel house hover howl hubcap huckle hug hula hum humble
humming hummus hungry hurry husky hut hyacinth ibis iceberg icebox icicle icy ideal igloo iguana imagine
impala inch ink inkwell inlet invent invite iris island ivory ivy jackal jacket jade jaguar jam jamboree jar
jasmine jasper jazz jeans jelly jester jetpack jetty jewel jicama jigsaw jingle jockey jog join joke jolly
journal joyful jubilee judge juggle juice juicy jukebox jump jumper jungle juniper kabob kale kangaroo kayak
kazoo kebab keel keen keep keepsake kelp kernel kestrel ketchup kettle key keynote kind kingdom kiosk kitchen
kite kitten kiwi knee knit knock knoll knot koala kumquat lace ladder ladle lagoon lake lamb lambda lamp
lantern lanyard lapel lapwing larch large lark lasagna lasso latch latte lattice laugh launch laurel lava
lavender lawn lead leaf leafy lean leap learn leash ledge legend lemon lemur lend lens lentil leopard leotard
letter lettuce library lichen lift light likable lilac lily lime linden linen linnet lion listen live lively
lizard llama lobby lobelia lobster locket locust lodge loft lofty log look loom lotus loud love lovely loyal
lucky luggage lullaby lumber lunar lunch lupine lute lynx macaw magic magnet magpie mailbox make mallard
mallow mambo mammoth manatee mango manor mantis mantle maple maraca marble march margin marimba marina market
marlin marmot marsh marvel mascot matcha mayfly meadow medal mellow melody melon mend mentor merlin mermaid
merry mesa metal meteor mighty mild milk millet mimosa mingle mink minnow mint minty mirror mistral misty
mitten mix mocha modern modest mole monarch monkey monsoon moody moon moose moped morel morning mosaic moss
mossy motel moth motion motor mouse move muddy muffin muffler mug mule munch mural museum mushroom music
muslin mussel mustang mustard nacho nap napkin narrow narwhal navy neat nebula nectar needle nest nettle newt
nibble nickel nifty night nimble nimbus noble nod nomad noodle noon nori north notebook notice nougat novel
nudge nugget nut nutmeg nutty oak oakmoss oasis oat oatmeal oboe ocarina ocean ocelot octopus offer okra olive
omega omelet onion onyx opal open opera orange orbit orca orchard orchid order orderly oregano origami oriole
ostrich otter ottoman outback outfit outpost oval overall owl owlet oyster pack paddle paella page pagoda
paint paisley pajamas palace palette palm pampas pancake panda panpipe pansy panther papaya paper paprika
parade parasol parfait parka parlor parrot parsley parsnip pass pasta pastry pasture pat patio pause pawpaw
pea peach peacock peanut peapod pear pearl pebble pecan pedal peek pegasus pelican pen pencil pendant penguin
pennant penny peony pepper perch perfume perky petal petite petunia pewter phoenix piano piccolo pick pickle
picnic pie pier pierogi pigeon pigment pillow pilot pimento pine pinecone pinto piper pirate pita pixel pixie pizza
plaid plain planet plant planter play plaza plover pluck plucky plum plume plush pocket podium poem point
polar polenta polish polite polka pomelo pompom poncho pond ponder pony poodle popcorn popover poppy porch
portal porter posh possum postman potato potluck pouch pounce prairie praise praline prance press pretzel
prime prince print prism promise proud pudding puddle pueblo puffin pull pulley puma pumice pumpkin puppet
puppy purple purr push puzzle pylon python quack quail quarry quartz quasar queen quiche quick quiet quilt
quirky quiver quokka rabbit raccoon race radar radiant radio radish raft rafter ragtime rain rainbow raisin
rake rambler ramen rampart ranch rapid rapids rare rascal rattle raven ravine ravioli reach ready recipe
reed reef regal reggae reindeer relax relay relic remedy rest return rhubarb rhyme ribbon rice rich riddle
ride ridge ringlet rinse ripple river roadmap roam roar robin robot rock rocker rocket rodeo roll romper roof
rooster rose rosebud rosy rotunda round row rowboat royal ruby rudder ruffle rug rumba runway rush rustic
rusty rye sable saddle safari saffron sage sail sailor salad salami salmon salsa salt samba sampler sand
sandal sandbox sandy sardine sashay sashimi satchel satin satsuma sauce saucer sauna savanna save savor savvy
scallop scamper scarf scenic scepter school scone scoop scooter scout scroll seagull seal search seaside see
seed sequin sesame sew shadow shady shaggy share shark sharp shawl sheep shell shelter sherbet shimmer shine
shingle shiny shiver shoebox shore short show shrimp shutter shy sidecar sierra signal silk silky silly silo
silver simple sing sip siren sit skate sketch ski skiff skillet skip skipper sky skylark skyline slalom slate
sled sleek sleepy sleet sleigh slide slim slipper slope sloth slow slumber small smart smile smiley smooth
snail snapper snappy sneeze sniff snooze snorkel snow snowball snowcap snowman snowy snug soap soar sock sofa
soft solar solid solve sonic sonnet soprano sorbet sort soup soybean spaniel spark sparkly sparrow spatula
speedy spice spicy spider spiffy spin spinach spindle spire splash sponge spoon spotty spring sprint sprout
spruce spry squall square squash squeak squid squirrel stable stack stadium stand star statue stay steady
steamer steep steeple steer stencil step stew sticky stir stirrup stone stork storm stormy stout straw stream
stroll strudel study sturdy sugar summer sun sunbeam sundae sundial sunny sunrise sunset super surf sushi
swallow swan sway sweater sweep swift swim swing swirl swoop syrup tabby table taco tadpole taffy talk tall
tamale tambour tame tandem tangelo tango tangy tap tapioca tapir tartan taste tasty tea teach teacup teal
teapot teddy tempo tender tent terrace terrier thank thermos thick thicket thimble think thistle thrifty
thrive throw thunder thyme tiara tickle tidbit tidy tiger timber tinsel tiny tiptoe toast toasty toboggan toffee tofu
tomato topaz topiary torch tornado toucan tough towel tower towpath toy tractor trail train tram trapeze
travel trawler tree treetop trellis trendy tricky trident trinket trivia trolley trophy trot trout true
truffle trumpet trusty tuba tuffet tugboat tulip tumble tumbler tuna tundra tunnel tureen turkey turnip turtle
tutu tuxedo tweed twig twin twirl twist typhoon ukulele unicorn unwrap upbeat upland urban urchin useful
utopia valley vanilla vapor vase vast velcro vellum velvet veranda verbena vessel vintage viola violet violin
visit visor vista vivid volcano vortex wade wafer waffle wagon wait wake walk walkway wallaby walleye walnut
walrus wand wander warbler warm warthog wasabi wash watch wave wavy wealthy weasel weekend wetland whale wharf
wheat whimsy whippet whirl whisk whisper whistle wicker wide widget wiggle wild wildcat willow win wind
windmill window windy wing wingtip wink winter wise wish witty wizard wobble wolf wombat wonder wooden wool
woolly work worthy wrap wren write yacht yam yarn yawn yeti yodel yogurt yonder young yoyo zany zebra zephyr
zero zesty zigzag zinnia zipper zippy zither zoom
`.trim().split(/\s+/);

// 2048 divides 65536, so a random 16-bit value modulo 2048 gives every word the same chance.
export function suggestWords(count = 4) {
  return [...crypto.getRandomValues(new Uint16Array(count))].map((v) => WORDS[v % WORDS.length]).join('-');
}
