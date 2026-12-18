import {Component, type ReactNode} from 'react';
import {VStack} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';

/** If the map fails (an old graphics card, a blocked tile server), the readings below still work. */
export class Guard extends Component<{children: ReactNode; label: string}, {error: Error | null}> {
  state = {error: null as Error | null};
  static getDerivedStateFromError(error: Error) {
    return {error};
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <VStack gap={2} padding={6} maxWidth="32rem">
        <Heading level={2}>The {this.props.label} could not draw</Heading>
        <Text color="secondary">{this.state.error.message}. The readings in the panels and below the map are still live.</Text>
        <Button label="Try again" onClick={() => this.setState({error: null})} />
      </VStack>
    );
  }
}
